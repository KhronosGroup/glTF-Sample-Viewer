import {
    GltfState,
    GltfView,
    ResourceLoaderUtils,
    instantiatedDocuments
} from "@khronosgroup/gltf-viewer";
import createDracoDecoderModule from "draco3d/draco_decoder_nodejs.js";
import dracoDecoderWasmUrl from "draco3d/draco_decoder.wasm?url";

import { createCameraController } from "./logic/camera_controller.js";
import { UIModel } from "./logic/uimodel.js";
import { GltfModelPathProvider, fillEnvironmentWithPaths } from "./model_path_provider.js";
import {
    getViewerState,
    updatePublished,
    updateSelection,
    updateUi,
    viewerStore
} from "./logic/viewer_store.js";
import { setCommand } from "./logic/commands.js";
import { registerCamera } from "./logic/ui_state_persistence.js";
import { notify } from "./logic/notifications.js";
import { attachDropZone } from "./logic/canvas_input.js";

import { validateBytes } from "gltf-validator";

// Toggles that only flip a flag in renderingParameters.enabledExtensions.
// Maps the Settings tab extension keys to their renderingParameters.enabledExtensions keys.
const EXTENSION_KEYS = {
    clearcoat: "KHR_materials_clearcoat",
    sheen: "KHR_materials_sheen",
    transmission: "KHR_materials_transmission",
    diffuseTransmission: "KHR_materials_diffuse_transmission",
    volume: "KHR_materials_volume",
    scattering: "KHR_materials_scatter",
    ior: "KHR_materials_ior",
    iridescence: "KHR_materials_iridescence",
    retroreflection: "KHR_materials_retroreflection",
    anisotropy: "KHR_materials_anisotropy",
    dispersion: "KHR_materials_dispersion",
    specular: "KHR_materials_specular",
    emissiveStrength: "KHR_materials_emissive_strength",
    hoverability: "KHR_node_hoverability",
    selectability: "KHR_node_selectability",
    nodeVisibility: "KHR_node_visibility",
    gaussianSplatting: "KHR_gaussian_splatting"
};

const ENVIRONMENT_ROTATIONS = { "+Z": 90.0, "-X": 180.0, "-Z": 270.0, "+X": 0.0 };

/**
 * One mirror entry: the store field, the `renderingParameters` field, and an
 * optional transform applied to the store value before assignment.
 * @typedef {[string, string, ((value: any) => any)?]} MirrorEntry
 */

/**
 * Declarative mirror of `config.lighting` onto the renderer's mutable
 * `renderingParameters`.
 * @type {MirrorEntry[]}
 */
const LIGHTING_FIELDS = [
    ["ibl", "useIBL"],
    ["punctualLights", "usePunctual"],
    ["renderEnv", "renderEnvironmentMap"],
    ["renderEnv", "useUniformEnvironment", (value) => !value],
    ["blurEnv", "blurEnvironmentMap"],
    ["iblIntensity", "iblIntensity", (value) => Math.pow(10, value)],
    ["exposure", "exposure", (value) => 1.0 / Math.pow(2.0, value)],
    ["toneMap", "toneMap"],
    ["rotation", "environmentRotation", (value) => ENVIRONMENT_ROTATIONS[value]]
];

/**
 * Direct one-to-one mirrors of `config.extensions` onto `renderingParameters`.
 * @type {MirrorEntry[]}
 */
const EXTENSION_FIELDS = [
    ["skinning", "skinning"],
    ["morphing", "morphing"],
    ["wireframe", "wireframe"],
    ["lightGizmos", "lightGizmos"],
    ["cameraGizmos", "cameraGizmos"],
    ["jointGizmos", "jointGizmos"],
    ["aabbGizmos", "aabbGizmos"],
    ["floatingPointFramebuffer", "floatingPointFramebuffer"]
];

function hexToLinearColor(hex) {
    const match = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex);
    if (match === null) {
        return undefined;
    }
    return [
        parseInt(match[1], 16) / 255.0,
        parseInt(match[2], 16) / 255.0,
        parseInt(match[3], 16) / 255.0,
        1.0
    ];
}

// The decoder's Emscripten glue looks for its .wasm next to itself, which is not where
// the bundler puts it.
const dracoDecoderLib = (moduleOptions) =>
    createDracoDecoderModule({ ...moduleOptions, locateFile: () => dracoDecoderWasmUrl });

// Transforms a local-space point by a column-major mat4.
const transformPoint = (matrix, point) => {
    const x = point[0];
    const y = point[1];
    const z = point[2];
    const w = matrix[3] * x + matrix[7] * y + matrix[11] * z + matrix[15] || 1;
    return [
        (matrix[0] * x + matrix[4] * y + matrix[8] * z + matrix[12]) / w,
        (matrix[1] * x + matrix[5] * y + matrix[9] * z + matrix[13]) / w,
        (matrix[2] * x + matrix[6] * y + matrix[10] * z + matrix[14]) / w
    ];
};

// Averages the world-space centroids of a node's mesh primitives. Mesh indices
// resolve against the document that owns the node, not the root document, because
// the node may come from an instantiated external asset.
const nodeWorldCentroid = (node) => {
    const owner = node?.ownerDocument;
    const mesh = node?.mesh !== undefined ? owner?.meshes?.[node.mesh] : undefined;
    if (!mesh) return undefined;
    const worldTransform = node.worldTransform;
    if (!worldTransform) return undefined;

    const sum = [0, 0, 0];
    let count = 0;
    for (const primitive of mesh.primitives) {
        if (!primitive.centroid) continue;
        const point = transformPoint(worldTransform, primitive.centroid);
        sum[0] += point[0];
        sum[1] += point[1];
        sum[2] += point[2];
        count += 1;
    }
    return count > 0 ? [sum[0] / count, sum[1] / count, sum[2] / count] : undefined;
};

// The world-space translation of a node, used to focus nodes that have no mesh.
const nodeWorldPosition = (node) => {
    const transform = node?.worldTransform;
    return transform ? [transform[12], transform[13], transform[14]] : undefined;
};

/**
 * Boots the viewer against a canvas and returns a teardown function.
 *
 * Everything acquired here — the render loop, the WebGL context, the physics
 * engine, the canvas listeners and the event subscriptions — is released again,
 * so the whole thing can be started twice in a row without leaking. React's
 * StrictMode does exactly that in development.
 */
export const initViewer = async (canvas) => {
    // The drop zone is attached before the slow startup awaits below, so a file
    // dropped while the viewer is still initialising is captured and buffered
    // rather than landing on a canvas with no handler yet.
    const pendingDrops = [];
    let dropHandler = (entries) => pendingDrops.push(entries);
    const detachDropZone = attachDropZone(
        canvas,
        (entries) => dropHandler(entries),
        () => updateUi({ showDropDownOverlay: false })
    );

    const context = canvas.getContext("webgl2", {
        alpha: false,
        antialias: true
    });
    updatePublished({
        supportsFloatingPointFramebuffer:
            !!context.getExtension("EXT_color_buffer_half_float") ||
            !!context.getExtension("EXT_color_buffer_float"),
        supportsWireframe: !!context.getExtension("WEBGL_polygon_mode"),
        supportsClipping: !!context.getExtension("WEBGL_clip_cull_distance")
    });

    const view = new GltfView(context);
    const resourceLoader = view.createResourceLoader(dracoDecoderLib);
    const state = view.createState();
    const cameraController = createCameraController(state);

    await state.physicsController.initializeEngine("NvidiaPhysX");
    updatePublished({ physicsEngineVersion: state.physicsController.getEngineVersion() });

    state.renderingParameters.useDirectionalLightsWithDisabledIBL = true;
    state.renderingParameters.toneMap = GltfState.ToneMaps.KHR_PBR_NEUTRAL;
    state.renderingParameters.debugOutput = GltfState.DebugOutput.NONE;

    state.graphController.addCustomEventListener("test/onSuccess", () => {
        const message = "Interactivity test succeeded";
        notify(message, "success");
    });
    state.graphController.addCustomEventListener("test/onFailed", () => {
        const message = "Interactivity test failed";
        console.error(message);
    });

    // Custom-event throw counters change while the graph runs, so the counters in
    // the Interactivity tab are refreshed through this callback rather than a store write
    // on every frame.
    state.graphController.onCustomEventsChanged = () => {
        updatePublished({ customEvents: state.graphController.customEventGroups() });
    };

    const emptyGltf = await resourceLoader.loadGltf(undefined, undefined, false);

    const pathProvider = new GltfModelPathProvider(
        "https://raw.githubusercontent.com/KhronosGroup/glTF-Sample-Assets/main"
    );
    await pathProvider.initialize();
    const environmentPaths = fillEnvironmentWithPaths(
        {
            Cannon_Exterior: "Cannon Exterior",
            footprint_court: "Footprint Court",
            pisa: "Pisa",
            doge2: "Doge's palace",
            ennis: "Dining room",
            field: "Field",
            helipad: "Helipad Goldenhour",
            papermill: "Papermill Ruins",
            neutral: "Studio Neutral",
            Colorful_Studio: "Colorful Studio",
            Wide_Street: "Wide Street"
        },
        "https://raw.githubusercontent.com/KhronosGroup/glTF-Sample-Environments/low_resolution_hdrs/"
    );

    const uiModel = new UIModel(pathProvider, environmentPaths, canvas);

    // Collected so every store subscription and command can be removed again on teardown.
    const subscriptions = [];

    // Applies a store change to the renderer and asks for a repaint.
    const applyRenderChange = (selector, apply) =>
        subscriptions.push(
            viewerStore.subscribe(selector, (next, previous) => {
                apply(next, previous);
                redraw = true;
            })
        );

    // True once torn down, so in-flight async work stops applying state.
    let disposed = false;

    // Only redraw glTF view upon user inputs, or when an animation is playing.
    let redraw = false;

    // The camera keeps following a focused node as it moves.
    const followNode = (node) =>
        cameraController.follow(node, () => nodeWorldCentroid(node) ?? nodeWorldPosition(node));
    // Nodes move during rendering (animation, interactivity, physics); the
    // renderer calls this once they have, right before drawing the frame.
    state.beforeDrawCallback = () => cameraController.trackFollowed();

    // A double-click asks the camera to focus on the picked node; the picking
    // result arrives on the next frame via the renderer's selection callback.
    let pendingFocus = false;
    state.selectionCallback = (result) => {
        if (!pendingFocus) return;
        if (result.node !== undefined) {
            // A node that drives an interactivity select listener keeps its double
            // click for selection rather than camera focus.
            if (!state.graphController.hasSelectListener(result.node)) {
                // Focusing a picked node snaps to its mesh centroid.
                const focus = nodeWorldCentroid(result.node) ?? result.position;
                if (focus) {
                    cameraController.focusOn(focus);
                    followNode(result.node);
                }
                // Mirror the focus into the scene-tree tab so the node is selected there.
                updateSelection({ focusedNode: result.node });
            }
        } else {
            // Double-clicking empty space returns the camera to its initial view,
            // whose focus is the scene centre rather than the world origin.
            cameraController.reset();
        }
        pendingFocus = false;
        redraw = true;
    };

    // Hover picking shows a pointer cursor over select-listener nodes. It costs a
    // render and a GPU read-back per mouse move, so the onHover handler only turns
    // it on while the asset has such nodes. (The renderer turns it on by itself for
    // interactivity hover events.)
    state.enableHover = false;
    state.hoverCallback = (result) => {
        canvas.style.cursor = state.graphController.hasSelectListener(result.node) ? "pointer" : "";
    };

    // ---------------------------------------------------------------- loading

    // Validation and loading both consume model selections. A newer selection
    // makes an older result irrelevant, so each carries an id and anything
    // stale is dropped rather than applied.
    let latestValidationId = 0;

    const validateModel = async (model) => {
        const validationId = ++latestValidationId;
        const validateOptions = {};
        let report;

        try {
            if (typeof model.mainFile === "string") {
                const parent = model.mainFile.substring(0, model.mainFile.lastIndexOf("/") + 1);
                validateOptions.uri = model.mainFile;
                validateOptions.externalResourceFunction = async (uri) =>
                    new Uint8Array(await (await fetch(parent + uri)).arrayBuffer());

                const buffer = await (await fetch(model.mainFile)).arrayBuffer();
                report = await validateBytes(new Uint8Array(buffer), validateOptions);
            } else if (Array.isArray(model.mainFile)) {
                validateOptions.uri = model.mainFile[0];
                validateOptions.externalResourceFunction = async (uri) => {
                    let actualPath = uri;
                    if (!ResourceLoaderUtils.isAbsoluteUrl(uri)) {
                        const parentPath = ResourceLoaderUtils.getContainingFolder(
                            model.mainFile[0]
                        );
                        actualPath = ResourceLoaderUtils.cleanRelativePath(parentPath + uri);
                    }
                    const found = model.additionalFiles.find(([path]) => path === actualPath);
                    if (found === undefined) {
                        throw new Error(`Missing file '${uri}'`);
                    }
                    return new Uint8Array(await found[1].arrayBuffer());
                };

                const buffer = await model.mainFile[1].arrayBuffer();
                report = await validateBytes(new Uint8Array(buffer), validateOptions);
            }
        } catch (error) {
            console.error(`Validation failed: ${error}`);
            report = { error: `Validation failed: ${error}` };
        }

        if (validationId === latestValidationId && !disposed) {
            uiModel.publishValidationReport(report);
        }
    };

    // A glTF load cannot be cancelled once it has started, and two of them running at the
    // same time corrupt each other's texture state. Queue the loads instead, and discard
    // any result that a newer selection has already superseded.
    let queuedLoads = Promise.resolve();
    let latestLoadId = 0;

    const applyLoadedGltf = (gltf) => {
        state.gltf = gltf;
        const defaultScene = state.gltf.scene;
        state.sceneIndex = defaultScene === undefined ? 0 : defaultScene;
        state.cameraNodeIndex = undefined;

        // Interactivity may live in the root document or in an instantiated
        // external asset (e.g. a wrapper that only embeds an interactive asset),
        // and it does not require a scene, so initialize it outside the scene block.
        const rootGraphs = state.gltf?.extensions?.KHR_interactivity?.graphs;
        const hasInteractivity =
            rootGraphs !== undefined ||
            [...instantiatedDocuments(state.gltf)].some(
                (document) => document.extensions?.KHR_interactivity?.graphs !== undefined
            );
        if (hasInteractivity) {
            state.graphController.initializeGraphs(state);
            if (rootGraphs !== undefined) {
                state.graphController.loadGraph(state.gltf.extensions.KHR_interactivity.graph ?? 0);
            }
            state.graphController.resumeGraph();
        } else {
            state.graphController.stopGraphEngine();
        }

        if (state.gltf.scenes.length != 0) {
            if (state.sceneIndex > state.gltf.scenes.length - 1) {
                state.sceneIndex = 0;
            }
            const scene = state.gltf.scenes[state.sceneIndex];
            scene.applyTransformHierarchy(state.gltf);
            if (!state.userCamera.enforceAspectRatio && canvas.width > 0 && canvas.height > 0) {
                state.userCamera.perspective.aspectRatio = canvas.width / canvas.height;
            }
            state.userCamera.resetView(state.gltf, state.sceneIndex);

            const urlParams = new URLSearchParams(window.location.search);
            const yaw = urlParams.get("yaw") ?? 0;
            const pitch = urlParams.get("pitch") ?? 0;
            const distance = urlParams.get("distance") ?? 0;
            state.userCamera.orbit(
                (yaw * (Math.PI / 180)) / state.userCamera.orbitSpeed,
                (pitch * (Math.PI / 180)) / state.userCamera.orbitSpeed
            );
            state.userCamera.zoomBy(distance);
            cameraController.syncProjection();

            state.animationIndices = [];
            for (let i = 0; i < gltf.animations.length; i++) {
                if (!gltf.nonDisjointAnimations(state.animationIndices).includes(i)) {
                    state.animationIndices.push(i);
                }
            }
            state.animationTimer.clearTimeOverride();
            state.animationTimer.start();

            state.physicsController.loadScene(state, state.sceneIndex);
            state.physicsController.resumeSimulation();
        }
    };

    // The source of the asset on screen, which exportGlb packs again.
    let loadedModel = undefined;

    const loadModel = (model) => {
        const loadId = ++latestLoadId;
        uiModel.goToLoadingState();

        // The thumbnail is read separately from the scene, which is the whole point of
        // the feature: it needs only the JSON and one image.
        resourceLoader
            .loadThumbnail(model.mainFile, model.additionalFiles)
            .then((thumbnail) => {
                if (loadId !== latestLoadId || disposed) {
                    uiModel.releaseThumbnail(thumbnail);
                    return;
                }
                uiModel.publishThumbnail(thumbnail);
            })
            .catch((error) => {
                // Only reached when the asset declares a thumbnail that cannot be read;
                // an asset without one resolves to undefined.
                console.warn("Could not read the asset thumbnail: " + error);
                if (loadId === latestLoadId && !disposed) {
                    uiModel.publishThumbnail(undefined);
                }
            });

        const run = queuedLoads.then(async () => {
            if (loadId !== latestLoadId || disposed) {
                return;
            }

            // Workaround for errors in ktx lib after loading an asset with ktx2 files for the second time:
            resourceLoader.initKtxLib();

            try {
                const gltf = await resourceLoader.loadGltf(
                    model.mainFile,
                    model.additionalFiles,
                    true
                );
                if (loadId !== latestLoadId) {
                    return;
                }
                applyLoadedGltf(gltf);
                loadedModel = model;
            } catch (error) {
                console.error("Loading failed: " + error);
                if (loadId !== latestLoadId) {
                    return;
                }
                loadedModel = undefined;
                state.gltf = emptyGltf;
                state.sceneIndex = 0;
                state.cameraNodeIndex = undefined;
            }

            uiModel.publishGltfLoaded(state);
            updatePublished({ canExportGlb: loadedModel !== undefined });
            uiModel.publishStatistics(view.gatherStatistics(state));
            uiModel.exitLoadingState();
            redraw = true;
        });

        queuedLoads = run.catch((error) => {
            console.error(error);
            uiModel.exitLoadingState();
        });
    };

    uiModel.onModel((model) => validateModel(model));
    uiModel.onModel((model) => loadModel(model));

    uiModel.onHdr((hdr) => {
        resourceLoader.loadEnvironment(hdr.hdr_path).then((environment) => {
            state.environment = environment;
            updatePublished({
                environmentPrecisionLimited: environment.iblIntensityScale !== 1.0
            });
            // We need to wait until the environment is loaded to redraw
            redraw = true;
        });
    });

    // ------------------------------------------------------------ user inputs

    const applyInteractivity = (enabled) => {
        state.renderingParameters.enabledExtensions.KHR_interactivity = enabled;
        const rootGraphs = state.gltf?.extensions?.KHR_interactivity?.graphs;
        const hasInteractivity =
            rootGraphs !== undefined ||
            [...instantiatedDocuments(state.gltf)].some(
                (document) => document.extensions?.KHR_interactivity?.graphs !== undefined
            );
        if (!hasInteractivity) {
            return;
        }
        if (enabled) {
            state.graphController.initializeGraphs(state);
            if (rootGraphs !== undefined) {
                state.graphController.loadGraph(state.gltf.extensions.KHR_interactivity.graph ?? 0);
            }
            if (getViewerState().selection.graphState) {
                state.graphController.resumeGraph();
                state.animationTimer.unpause();
            } else {
                state.graphController.pauseGraph();
                state.animationTimer.pause();
            }
        } else {
            state.graphController.stopGraphEngine();
            if (getViewerState().selection.animationState) {
                state.animationTimer.unpause();
            } else {
                state.animationTimer.pause();
            }
        }
    };

    /**
     * The clear color doubles as the uniform environment color, so it follows the
     * environment lighting: black when IBL is off, otherwise the selected color.
     */
    const syncClearColor = () => {
        const color = hexToLinearColor(getViewerState().selection.clearColor);
        if (!getViewerState().config.lighting.ibl || color === undefined) {
            state.renderingParameters.clearColor = [0, 0, 0, 1];
            state.renderingParameters.uniformEnvironmentColor = [0, 0, 0];
            return;
        }
        state.renderingParameters.clearColor = color;
        state.renderingParameters.uniformEnvironmentColor = [color[0], color[1], color[2]];
    };

    /**
     * @param {import("./logic/viewer_store.js").LightingConfig} lighting
     */
    const applyLighting = (lighting) => {
        for (const [from, to, transform] of LIGHTING_FIELDS) {
            state.renderingParameters[to] = transform ? transform(lighting[from]) : lighting[from];
        }
        syncClearColor();
    };

    /**
     * @param {import("./logic/viewer_store.js").ExtensionsConfig} extensions
     * @param {import("./logic/viewer_store.js").ExtensionsConfig} [previous]
     */
    const applyExtensions = (extensions, previous) => {
        for (const [from, to] of EXTENSION_FIELDS) {
            state.renderingParameters[to] = extensions[from];
        }
        for (const [key, extension] of Object.entries(EXTENSION_KEYS)) {
            state.renderingParameters.enabledExtensions[extension] = extensions[key];
        }
        if (extensions.interactivity !== previous?.interactivity) {
            applyInteractivity(extensions.interactivity);
        }
        if (extensions.physics !== previous?.physics) {
            state.physicsController.setPhysicsEnabled(state, extensions.physics);
            // Rebuilding the simulation on re-enable leaves it paused; carry on from
            // the play/pause state the Physics tab holds.
            if (extensions.physics && getViewerState().selection.physicsState) {
                state.physicsController.resumeSimulation();
            }
        }
    };

    applyRenderChange((s) => s.config.lighting, applyLighting);
    applyRenderChange((s) => s.config.extensions, applyExtensions);
    applyRenderChange(
        (s) => s.config.debugChannel,
        (v) => {
            state.renderingParameters.debugOutput = v;
        }
    );
    applyRenderChange(
        (s) => s.config.clipping,
        (v) => {
            state.renderingParameters.clipping = { ...state.renderingParameters.clipping, ...v };
        }
    );
    applyRenderChange(
        (s) => s.config.physicsDebug,
        (debug) => {
            state.physicsController.enableDebugColliders(debug.colliders);
            state.physicsController.enableDebugJoints(debug.joints);
        }
    );
    applyRenderChange(
        (s) => s.config.debugShapes,
        (debugShapes) => {
            state.renderingParameters.debugShapes = {
                ...debugShapes,
                boundingVolumes: debugShapes.boundingVolumes
                    ? GltfState.BoundingVolumeMode.ALL
                    : GltfState.BoundingVolumeMode.NONE
            };
        }
    );
    applyRenderChange(
        (s) => s.config.cullByBoundingVolume,
        (enabled) => {
            state.renderingParameters.cullByBoundingVolume = enabled;
        }
    );
    applyRenderChange(
        (s) => s.selection.selectedVariant,
        (v) => {
            state.variant = v ?? undefined;
        }
    );

    const applyMorphWeightOverrides = (overrides) => {
        state.gltf.nodes.forEach((node, nodeIndex) => {
            const nodeOverrides = overrides[nodeIndex];
            const targetCount = state.gltf.meshes[node.mesh]?.primitives[0]?.targets.length ?? 0;
            if (nodeOverrides === undefined || targetCount === 0) {
                node.morphWeightOverrides = undefined;
                return;
            }
            const weights = Array.from(
                { length: targetCount },
                (_, targetIndex) => nodeOverrides[targetIndex] ?? undefined
            );
            node.morphWeightOverrides = weights.every((weight) => weight === undefined)
                ? undefined
                : weights;
        });
        uiModel.publishMorphWeights(state);
    };

    applyRenderChange((s) => s.selection.morphWeightOverrides, applyMorphWeightOverrides);

    const applyVisibilityOverrides = (overrides) => {
        for (const document of [state.gltf, ...instantiatedDocuments(state.gltf)]) {
            document.nodes.forEach((node) => {
                node.visibilityOverride =
                    overrides[`${document.documentId}:${node.gltfObjectIndex}`];
            });
        }
    };

    applyRenderChange((s) => s.selection.visibilityOverrides, applyVisibilityOverrides);

    applyRenderChange((s) => s.selection.clearColor, syncClearColor);

    subscriptions.push(
        viewerStore.subscribe(
            (s) => s.selection.selectedScene,
            (value) => {
                const sceneIndex = Number(value);
                // A model load republishes the scene the renderer is already showing,
                // so only apply a change the renderer has not applied yet.
                if (sceneIndex === state.sceneIndex) {
                    return;
                }
                state.sceneIndex = sceneIndex !== -1 ? sceneIndex : undefined;
                state.cameraNodeIndex = undefined;

                const scene = state.gltf.scenes[state.sceneIndex];
                if (scene !== undefined) {
                    scene.applyTransformHierarchy(state.gltf);
                    state.userCamera.resetView(state.gltf, state.sceneIndex);
                    cameraController.syncProjection();
                    state.physicsController.loadScene(state, state.sceneIndex);
                }

                uiModel.publishCameras(state);
                uiModel.publishMorphWeights(state);
                uiModel.publishStatistics(view.gatherStatistics(state));
                redraw = true;
            }
        )
    );

    applyRenderChange(
        (s) => s.selection.selectedCamera,
        (camera) => {
            state.cameraNodeIndex = camera !== -1 ? camera : undefined;
        }
    );

    applyRenderChange(
        (s) => s.selection.selectedAnimations,
        (indices) => {
            // Disable all animations which are not disjoint to the current selection.
            uiModel.publishDisabledAnimations(state.gltf.nonDisjointAnimations(indices));
            state.animationIndices = indices;
        }
    );

    subscriptions.push(
        viewerStore.subscribe(
            (s) => s.selection.animationState,
            (playing) => {
                if (playing) {
                    state.animationTimer.unpause();
                } else {
                    state.animationTimer.pause();
                }
            }
        )
    );

    subscriptions.push(
        setCommand("animationResetChanged", () => {
            state.animationTimer.reset();
            redraw = true;
        })
    );

    applyRenderChange(
        (s) => s.selection.animationTimeOverride,
        (time) => {
            if (time === null || time === undefined) {
                state.animationTimer.clearTimeOverride();
            } else {
                state.animationTimer.setTimeOverride(time);
            }
        }
    );

    subscriptions.push(
        viewerStore.subscribe(
            (s) => s.selection.graphState,
            (playing) => {
                if (playing) {
                    state.graphController.resumeGraph();
                    state.animationTimer.unpause();
                } else {
                    state.graphController.pauseGraph();
                    state.animationTimer.pause();
                }
            }
        )
    );

    subscriptions.push(
        setCommand("graphResetChanged", () => {
            state.graphController.resetGraph();
            redraw = true;
        })
    );

    subscriptions.push(
        viewerStore.subscribe(
            (s) => s.selection.selectedGraph,
            (graphIndex) => {
                if (graphIndex === null || graphIndex === undefined) {
                    return;
                }
                // A model load republishes the graph the renderer is already running,
                // so only apply a change the renderer has not applied yet.
                if (graphIndex === state.graphController.graphIndex) {
                    return;
                }
                state.graphController.loadGraph(graphIndex);
            }
        )
    );

    subscriptions.push(
        setCommand("customEventSendClicked", (eventData) => {
            if (eventData && eventData.eventId) {
                state.graphController.dispatchEventOn(
                    eventData.source,
                    eventData.eventId,
                    eventData.values ?? {}
                );
            }
        })
    );

    subscriptions.push(
        viewerStore.subscribe(
            (s) => s.selection.physicsState,
            (enabled) => {
                if (enabled) {
                    state.physicsController.resumeSimulation();
                } else {
                    state.physicsController.pauseSimulation();
                }
            }
        )
    );

    subscriptions.push(
        setCommand("physicsResetChanged", () => {
            state.physicsController.resetScene();
            state.gltf.resetAnimatedProperties(state.sceneIndex);
            state.physicsController.loadScene(state, state.sceneIndex);
            redraw = true;
        })
    );

    subscriptions.push(
        setCommand("physicsStepChanged", () => {
            state.physicsController.simulateStep(state, 1 / 60);
            state.gltf.resetAllDirtyFlags();
            redraw = true;
        })
    );

    // ------------------------------------------------------------- downloads

    const downloadDataURL = (filename, dataURL) => {
        const element = document.createElement("a");
        element.setAttribute("href", dataURL);
        element.setAttribute("download", filename);
        element.style.display = "none";
        document.body.appendChild(element);
        element.click();
        document.body.removeChild(element);
    };

    // Compose a column-major mat4 from a glTF node's transform (TRS or matrix).
    const nodeTransform = (node) => {
        if (Array.isArray(node.matrix) && node.matrix.length === 16) {
            return node.matrix;
        }
        const [tx, ty, tz] = node.translation ?? [0, 0, 0];
        const [x, y, z, w] = node.rotation ?? [0, 0, 0, 1];
        const [sx, sy, sz] = node.scale ?? [1, 1, 1];
        const xx = x * x;
        const yy = y * y;
        const zz = z * z;
        const xy = x * y;
        const xz = x * z;
        const yz = y * z;
        const wx = w * x;
        const wy = w * y;
        const wz = w * z;
        return [
            (1 - 2 * (yy + zz)) * sx,
            2 * (xy + wz) * sx,
            2 * (xz - wy) * sx,
            0,
            2 * (xy - wz) * sy,
            (1 - 2 * (xx + zz)) * sy,
            2 * (yz + wx) * sy,
            0,
            2 * (xz + wy) * sz,
            2 * (yz - wx) * sz,
            (1 - 2 * (xx + yy)) * sz,
            0,
            tx,
            ty,
            tz,
            1
        ];
    };

    subscriptions.push(
        setCommand("cameraExport", () => {
            // `cameraNodeIndex` is a node index, so resolve the camera through the
            // node's camera reference rather than indexing `cameras` directly.
            let camera = state.userCamera;
            if (state.cameraNodeIndex !== undefined) {
                camera = state.gltf.cameras[state.gltf.nodes[state.cameraNodeIndex].camera];
                camera.setNode(state.gltf, state.cameraNodeIndex);
            }
            const gltf = JSON.stringify(camera.getDescription(state.gltf), undefined, 4);
            downloadDataURL(
                "camera.gltf",
                "data:text/plain;charset=utf-8," + encodeURIComponent(gltf)
            );
        })
    );

    subscriptions.push(
        setCommand("exportGlb", async () => {
            const model = loadedModel;
            if (model === undefined) {
                return;
            }
            const path = Array.isArray(model.mainFile) ? model.mainFile[0] : model.mainFile;
            const name = String(path ?? "model")
                .split(/[?#]/)[0]
                .split("/")
                .pop()
                .replace(/\.(gltf|glb)$/i, "");
            try {
                const glb = await resourceLoader.exportGlb(model.mainFile, model.additionalFiles);
                const url = URL.createObjectURL(new Blob([glb], { type: "model/gltf-binary" }));
                downloadDataURL(`${name || "model"}.glb`, url);
                // The click has started the download; give it a moment before revoking.
                setTimeout(() => URL.revokeObjectURL(url), 10000);
            } catch (error) {
                console.error("Exporting the GLB failed: " + error.message);
            }
        })
    );

    subscriptions.push(
        setCommand("cameraImport", (text) => {
            try {
                const json = JSON.parse(text);
                const camera = json?.cameras?.[0];
                const node = json?.nodes?.find((n) => n.camera === 0) ?? json?.nodes?.[0];
                if (!camera || !node) return;
                const matrix = nodeTransform(node);
                cameraController.importCamera({ camera, matrix });
                redraw = true;
            } catch (error) {
                console.error("Failed to import camera", error);
            }
        })
    );

    subscriptions.push(
        setCommand("captureCanvas", () => {
            view.renderFrame(state, canvas.width, canvas.height);
            downloadDataURL("capture.png", canvas.toDataURL());
        })
    );

    // Camera controls arrive as commands; the controller owns the camera
    // state, while the input handlers below only push raw deltas into it.
    applyRenderChange(
        (s) => s.selection.cameraMode,
        (mode) => {
            cameraController.setMode(mode);
        }
    );
    applyRenderChange(
        (s) => s.selection.cameraProjection,
        (type) => {
            cameraController.setProjection(type);
        }
    );
    applyRenderChange(
        (s) => s.selection.cameraFov,
        (fov) => {
            cameraController.setFov(fov);
        }
    );
    applyRenderChange(
        (s) => s.selection.enforceAspectRatio,
        () => {
            cameraController.syncAspectRatio();
        }
    );
    applyRenderChange(
        (s) => s.selection.cameraAspectRatio,
        () => {
            cameraController.syncAspectRatio();
        }
    );
    subscriptions.push(
        setCommand("cameraLookAtChanged", (axis) => {
            cameraController.lookAt(axis);
            redraw = true;
        })
    );
    subscriptions.push(
        setCommand("cameraResetChanged", () => {
            cameraController.reset();
            redraw = true;
        })
    );
    subscriptions.push(
        setCommand("focusObjectChanged", (node) => {
            const position = nodeWorldCentroid(node) ?? nodeWorldPosition(node);
            if (position !== undefined) {
                cameraController.focusOn(position);
                followNode(node);
                redraw = true;
            }
        })
    );
    uiModel.onOrbit((orbit) => {
        cameraController.pushOrbit(orbit.deltaPhi, orbit.deltaTheta, orbit.arcball);
        redraw = true;
    });
    uiModel.onPan((pan) => {
        cameraController.pushPan(pan.deltaX, -pan.deltaY);
        redraw = true;
    });
    uiModel.onZoom((zoom) => {
        cameraController.pushZoom(zoom.deltaZoom);
        redraw = true;
    });

    uiModel.onSelection((selection) => {
        pendingFocus = false;
        const devicePixelRatio = window.devicePixelRatio || 1;
        state.selectionPositions[0].x = Math.floor(selection.x * devicePixelRatio);
        state.selectionPositions[0].y = Math.floor(selection.y * devicePixelRatio);
        state.triggerSelection = true;
        redraw = true;
    });

    uiModel.onFocus((position) => {
        pendingFocus = true;
        const devicePixelRatio = window.devicePixelRatio || 1;
        state.selectionPositions[0].x = Math.floor(position.x * devicePixelRatio);
        state.selectionPositions[0].y = Math.floor(position.y * devicePixelRatio);
        state.triggerSelection = true;
        redraw = true;
    });

    uiModel.onHover((selection) => {
        state.enableHover = state.graphController.hasSelectListeners();
        if (selection.x === undefined || selection.y === undefined) {
            state.hoverPositions[0].x = undefined;
            state.hoverPositions[0].y = undefined;
            canvas.style.cursor = "";
        } else {
            const devicePixelRatio = window.devicePixelRatio || 1;
            state.hoverPositions[0].x = Math.floor(selection.x * devicePixelRatio);
            state.hoverPositions[0].y = Math.floor(selection.y * devicePixelRatio);
        }
        // Only redraw when something picks the hovered node.
        if (state.enableHover || state.graphController.needsHover()) {
            redraw = true;
        }
    });

    // Handlers are registered, so the initial model and environment can go out.
    registerCamera(cameraController);
    uiModel.start();

    // Route drops to the now-ready model layer, then replay any that arrived
    // during startup. Reassigning first means a drop between the two statements
    // is handled directly rather than buffered and never drained.
    dropHandler = (entries) =>
        Promise.resolve(uiModel.handleDrop(entries)).catch((error) =>
            console.error(`Reading the dropped files failed: ${error}`)
        );
    for (const entries of pendingDrops.splice(0)) {
        dropHandler(entries);
    }

    // Pause physics while the tab is inactive so a long absence does not turn into
    // one huge physics step when focus returns.
    let pausedByInactivity = false;
    const handleInactive = () => {
        if (state.physicsController.playing) {
            state.physicsController.pauseSimulation();
            pausedByInactivity = true;
        }
    };
    const handleActive = () => {
        if (pausedByInactivity && !document.hidden) {
            state.physicsController.resumeSimulation();
            pausedByInactivity = false;
        }
    };
    const handleVisibilityChange = () => {
        if (document.hidden) {
            handleInactive();
        } else {
            handleActive();
        }
    };
    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("blur", handleInactive);
    window.addEventListener("focus", handleActive);
    // ------------------------------------------------------------ render loop

    const past = {};
    let animationFrame = null;
    const update = () => {
        const devicePixelRatio = window.devicePixelRatio || 1;

        redraw |= cameraController.tick();

        // set the size of the drawingBuffer based on the size it's displayed.
        canvas.width = Math.floor(canvas.clientWidth * devicePixelRatio);
        canvas.height = Math.floor(canvas.clientHeight * devicePixelRatio);
        // A collapsed viewport has no aspect ratio; fitting the camera to it would
        // give it an infinite distance. Wait until it has a size again, and keep
        // the last real size so getting it back is compared against that.
        if (canvas.width === 0 || canvas.height === 0) {
            animationFrame = window.requestAnimationFrame(update);
            return;
        }
        redraw |= !state.animationTimer.paused && state.animationIndices.length > 0;
        // Animations declared by instantiated external assets have no entry in the
        // animation UI, so `animationIndices` cannot see them. The loader flags the
        // asset instead; redraw for it or the canvas goes still while it plays.
        redraw |= !state.animationTimer.paused && state.gltf?.hasInstancedAnimations === true;
        redraw |= state.graphController.playing;
        redraw |= past.width != canvas.width || past.height != canvas.height;
        redraw |= state.physicsController.enabled && state.physicsController.playing;
        redraw |= state.needsRedraw;

        // Do not redraw when loading is in progress
        if (getViewerState().ui.isLoading) {
            redraw = false;
        }

        // Refit view if canvas changes significantly
        if (
            canvas.width / past.width < 0.5 ||
            canvas.width / past.width > 2.0 ||
            canvas.height / past.height < 0.5 ||
            canvas.height / past.height > 2.0
        ) {
            if (!state.userCamera.enforceAspectRatio) {
                state.userCamera.perspective.aspectRatio = canvas.width / canvas.height;
            }
            state.userCamera.fitViewToScene(state.gltf, state.sceneIndex);
            cameraController.syncProjection();
        }

        past.width = canvas.width;
        past.height = canvas.height;

        if (redraw) {
            redraw = false;
            view.renderFrame(state, canvas.width, canvas.height);
        }

        animationFrame = window.requestAnimationFrame(update);
    };

    // After this start executing animation loop.
    animationFrame = window.requestAnimationFrame(update);

    return () => {
        disposed = true;
        if (animationFrame !== null) {
            window.cancelAnimationFrame(animationFrame);
            animationFrame = null;
        }
        for (const unsubscribe of subscriptions) {
            unsubscribe();
        }
        subscriptions.length = 0;
        document.removeEventListener("visibilitychange", handleVisibilityChange);
        window.removeEventListener("blur", handleInactive);
        window.removeEventListener("focus", handleActive);
        detachDropZone();
        uiModel.dispose();
        state.graphController.stopGraphEngine();
        state.physicsController.pauseSimulation();
        updateUi({ isLoading: false });
    };
};
