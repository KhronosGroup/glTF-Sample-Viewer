// Keeps UI state (the open tab, the scene tree's view and selection, and the node
// the camera follows) across page reloads, next to the dropped asset in IndexedDB.
//
// The open tab applies to whatever loads. The rest refers to entries of one
// asset's scene tree, so it is only restored when the first asset to load after
// the reload is the one it was saved for.

import { commands } from "./commands.js";
import { getPersisted, putPersisted } from "./persistent_store.js";
import { findEntryByFocus, findEntryByKey } from "./scene_tree_lookup.js";
import { getViewerState, updateSceneTree, updateUi, viewerStore } from "./viewer_store.js";

const UI_STATE_KEY = "ui-state";
// Store changes can come every frame (e.g. live values), so writes are throttled.
const SAVE_INTERVAL_MS = 500;

// The asset-specific part of the saved state, held from startup until the first
// asset has loaded so that loading it (which resets the tree) does not overwrite it.
let pendingAssetState;
let lastSaved;
let saveTimer;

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
        followedKey: followed
    };
}

function save() {
    saveTimer = undefined;
    const state = getViewerState();
    const snapshot = {
        activeTab: state.ui.activeTab,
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
 * Restores the saved open tab, keeps the rest for `applyRestoredAssetState`, and
 * starts saving changes. Call once at startup, before the first asset loads.
 */
export async function restoreUiState() {
    const saved = await getPersisted(UI_STATE_KEY).catch(() => undefined);
    if (saved !== undefined) {
        lastSaved = JSON.stringify(saved);
        if (saved.activeTab !== undefined) {
            updateUi({ activeTab: saved.activeTab });
        }
        if (saved.model !== undefined) {
            pendingAssetState = {
                model: saved.model,
                sceneTree: saved.sceneTree,
                followedKey: saved.followedKey
            };
        }
    }
    viewerStore.subscribe(() => {
        saveTimer ??= setTimeout(save, SAVE_INTERVAL_MS);
    });
}

/**
 * Applies the saved scene tree state and camera focus if the asset that just
 * loaded is the one they were saved for. Only the first load after startup
 * restores anything; call it once the asset's tree has been published.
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

    if (saved.followedKey !== undefined) {
        const followed = findEntryByKey(nodeTree, saved.followedKey)?.entry.focus;
        if (followed !== undefined) {
            commands.focusObjectChanged(followed);
        }
    }
}
