// Keeps UI state across page reloads, next to the dropped asset in IndexedDB.
//
// Some of it applies to whatever loads: the open tab, whether the menu is shown
// and the user camera's settings. The rest belongs to one asset (its scene tree
// view and selection, the node the camera follows and the camera's pose), so it
// is only restored when the first asset to load after the reload is the one it
// was saved for.

import { commands } from "./commands.js";
import { isMobile } from "./layout.js";
import { getPersisted, putPersisted } from "./persistent_store.js";
import { findEntryByFocus, findEntryByKey } from "./scene_tree_lookup.js";
import { getViewerState, updateSceneTree, updateSelection, updateUi } from "./viewer_store.js";

const UI_STATE_KEY = "ui-state";
// The camera pose changes outside the store, so the state is polled rather than
// saved on store changes; unchanged state is not written.
const SAVE_INTERVAL_MS = 500;
// The user camera settings kept from the selection slice.
const CAMERA_SETTINGS = [
    "cameraMode",
    "cameraProjection",
    "cameraFov",
    "enforceAspectRatio",
    "cameraAspectRatio"
];

// The asset-specific part of the saved state, held from startup until the first
// asset has loaded so that loading it (which resets the tree and the camera) does
// not overwrite it.
let pendingAssetState;
let lastSaved;
// The camera controller, for its pose (getPose / setPose).
let camera;

/** Gives access to the user camera's pose. Call before `restoreUiState`. */
export function registerCamera(controller) {
    camera = controller;
}

function modelId(selection) {
    return { name: selection.selectedModel, dropped: selection.selectedModelIsDropped };
}

function assetSnapshot(state) {
    const { sceneTree, selection, published } = state;
    const followed =
        selection.followedNode === undefined
            ? undefined
            : findEntryByFocus(published.nodeTree, selection.followedNode)?.entry.key;
    return {
        model: modelId(selection),
        sceneTree: {
            mode: sceneTree.mode,
            selectedKey: sceneTree.selectedEntry?.key,
            expandedKeys: sceneTree.expandedKeys,
            collapsedBoxes: sceneTree.collapsedBoxes
        },
        followedKey: followed,
        cameraPose: camera?.getPose()
    };
}

function save() {
    const state = getViewerState();
    // Nothing is known about an asset until it has loaded.
    if (pendingAssetState === undefined && state.ui.isLoading) {
        return;
    }
    const snapshot = {
        activeTab: state.ui.activeTab,
        menuVisible: state.ui.menuVisible,
        camera: Object.fromEntries(CAMERA_SETTINGS.map((key) => [key, state.selection[key]])),
        ...(pendingAssetState ?? assetSnapshot(state))
    };
    const serialized = JSON.stringify(snapshot);
    if (serialized === lastSaved) {
        return;
    }
    lastSaved = serialized;
    putPersisted(UI_STATE_KEY, snapshot).catch((error) =>
        console.warn("Could not persist the UI state", error)
    );
}

/**
 * Restores the state that applies to any asset, keeps the rest for
 * `applyRestoredAssetState`, and starts saving changes. Call once at startup,
 * before the first asset loads.
 */
export async function restoreUiState() {
    const saved = await getPersisted(UI_STATE_KEY).catch(() => undefined);
    if (saved !== undefined) {
        lastSaved = JSON.stringify(saved);
        if (saved.activeTab !== undefined) {
            updateUi({ activeTab: saved.activeTab });
        }
        // On a phone the menu covers the viewer, so it always starts hidden there.
        if (saved.menuVisible !== undefined && !isMobile()) {
            updateUi({ menuVisible: saved.menuVisible });
        }
        if (saved.camera !== undefined) {
            updateSelection(
                Object.fromEntries(
                    CAMERA_SETTINGS.filter((key) => saved.camera[key] !== undefined).map((key) => [
                        key,
                        saved.camera[key]
                    ])
                )
            );
        }
        if (saved.model !== undefined) {
            pendingAssetState = {
                model: saved.model,
                sceneTree: saved.sceneTree,
                followedKey: saved.followedKey,
                cameraPose: saved.cameraPose
            };
        }
    }
    setInterval(save, SAVE_INTERVAL_MS);
}

/**
 * Applies the saved scene tree state, camera pose and followed node if the
 * asset that just loaded is the one they were saved for. Only the first load
 * after startup restores anything; call it once the asset's tree has been
 * published and the camera fitted to it.
 */
export function applyRestoredAssetState() {
    const saved = pendingAssetState;
    pendingAssetState = undefined;
    if (saved === undefined) {
        return;
    }
    const state = getViewerState();
    const current = modelId(state.selection);
    if (saved.model.name !== current.name || saved.model.dropped !== current.dropped) {
        return;
    }

    const { nodeTree, assetTree } = state.published;
    const mode = saved.sceneTree?.mode === "assets" && assetTree.length > 0 ? "assets" : "nodes";
    const tree = mode === "nodes" ? nodeTree : assetTree;
    updateSceneTree({
        mode,
        selectedEntry:
            saved.sceneTree?.selectedKey === undefined
                ? undefined
                : findEntryByKey(tree, saved.sceneTree.selectedKey)?.entry,
        expandedKeys: saved.sceneTree?.expandedKeys ?? state.sceneTree.expandedKeys,
        collapsedBoxes: saved.sceneTree?.collapsedBoxes ?? state.sceneTree.collapsedBoxes
    });

    // A link that sets the camera wins over the saved pose.
    const params = new URLSearchParams(window.location.search);
    const urlSetsCamera = ["yaw", "pitch", "distance"].some((name) => params.has(name));
    if (saved.cameraPose !== undefined && !urlSetsCamera) {
        camera?.setPose(saved.cameraPose);
    }

    // Following keeps the restored angles and distance and moves the orbit point
    // to where the node is now.
    if (saved.followedKey !== undefined) {
        const followed = findEntryByKey(nodeTree, saved.followedKey)?.entry.focus;
        if (followed !== undefined) {
            commands.focusObjectChanged(followed);
        }
    }
}
