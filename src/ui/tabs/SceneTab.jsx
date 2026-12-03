import { useEffect, useState } from "react";
import {
    Bone,
    Box,
    BoxDashed,
    Boxes,
    Camera,
    ChevronDown,
    ChevronRight,
    CircleBounce,
    CirclePlay,
    Copy,
    Eye,
    EyeOff,
    Folder,
    Layers,
    Lightbulb,
    Link,
    Move3d,
    MousePointerClick,
    PaintBucket,
    Pyramid
} from "lucide-react";
import { commands } from "../../logic/commands.js";
import { canonicalExtensionName, canonicalPropName } from "../../logic/material_naming.js";
import { liveNodeMeta } from "../../logic/uimodel.js";
import { findEntryByFocus } from "../../logic/scene_tree_lookup.js";
import { setViewerState, updateSceneTree, useViewerStore } from "../store.js";
import { Field, SegmentedControl } from "../controls.jsx";
import { JsonTree } from "../JsonTree.jsx";

// Icon per entry kind, keyed by the `meta.type` built for each tree entry.
const TYPE_ICONS = {
    Mesh: Box,
    Camera: Camera,
    Light: Lightbulb,
    "External asset": Boxes,
    Node: Folder
};

// Icon per details-box type.
const BOX_ICONS = {
    Mesh: Box,
    Material: PaintBucket,
    Shape: Pyramid,
    Collider: BoxDashed,
    Trigger: Box,
    Motion: CircleBounce,
    Joint: Link,
    Camera: Camera,
    Light: Lightbulb,
    Transform: Move3d,
    Skin: Bone,
    Weights: Layers,
    "External Asset": Boxes,
    Animations: CirclePlay,
    Instancing: Copy
};

// How often the selected node's details are re-read, in milliseconds.
const LIVE_DETAILS_INTERVAL = 100;

// Serializes detail boxes for change detection. Node references hold the live
// node, which is skipped: its label identifies it.
function boxesSignature(boxes) {
    return JSON.stringify(boxes, function (key, value) {
        return key === "node" && this?.kind === "node" ? undefined : value;
    });
}

/**
 * The selected entry's details, kept current while the tab is open. The tree's
 * entries carry their details from load time, so a node entry's are re-read on
 * an interval and replaced whenever a value changed, e.g. through an animation.
 * Asset entries describe files and keep theirs.
 */
function useLiveMeta(entry, isNode) {
    const [live, setLive] = useState(undefined);
    const node = isNode ? entry?.focus : undefined;

    useEffect(() => {
        if (node === undefined) {
            return undefined;
        }
        let signature = boxesSignature(entry.meta.boxes);
        const timer = setInterval(() => {
            const meta = liveNodeMeta(node);
            const next = boxesSignature(meta.boxes);
            if (next !== signature) {
                signature = next;
                setLive({ entry, meta });
            }
        }, LIVE_DETAILS_INTERVAL);
        return () => clearInterval(timer);
    }, [entry, node]);

    return live !== undefined && live.entry === entry ? live.meta : entry?.meta;
}

// The rows the tree shows: every entry whose ancestors are all expanded, in
// display order, with its depth. Flat so the rows can be striped by position.
function visibleRows(entries, expandedKeys, depth = 0, rows = []) {
    for (const entry of entries) {
        rows.push({ entry, depth });
        if (expandedKeys.has(entry.key)) {
            visibleRows(entry.children, expandedKeys, depth + 1, rows);
        }
    }
    return rows;
}

/**
 * One row of the tree. Expansion is controlled by the parent (`expandedKeys`) so
 * ancestors can be revealed when the viewer selects a node. A single click selects
 * the entry (shown below the tree); double-clicking centres the viewer on it.
 */
function TreeRow({ entry, depth, striped, selected, expanded, onToggleExpand, onSelect }) {
    const hasChildren = entry.children.length > 0;
    const TypeIcon = TYPE_ICONS[entry.meta.type] ?? Folder;

    return (
        <div
            className={`flex cursor-pointer items-center gap-1 py-0.5 pr-2 select-none ${
                selected ? "bg-accent-dim" : `hover:bg-card-inner ${striped ? "bg-ink/5" : ""}`
            }`}
            style={{ paddingLeft: `${4 + depth * 14}px` }}
            title={entry.name}
            onClick={() => onSelect(entry)}
            onDoubleClick={() => {
                // A node with an interactivity select listener keeps its double
                // click for selection rather than camera focus.
                if (entry.focus && !entry.hasSelectListener) {
                    commands.focusObjectChanged(entry.focus);
                }
            }}
        >
            {hasChildren ? (
                <button
                    type="button"
                    aria-label={expanded ? "Collapse" : "Expand"}
                    aria-expanded={expanded}
                    onClick={(event) => {
                        event.stopPropagation();
                        onToggleExpand(entry.key);
                    }}
                    onDoubleClick={(event) => event.stopPropagation()}
                    className="text-ink-dim hover:bg-card-inner hover:text-ink active:bg-accent-dim flex size-5 shrink-0 items-center justify-center rounded transition-colors"
                >
                    <ChevronRight
                        size={14}
                        aria-hidden="true"
                        className={`motion-safe:transition-transform ${expanded ? "rotate-90" : ""}`}
                    />
                </button>
            ) : (
                <span className="size-5 shrink-0" aria-hidden="true" />
            )}
            <TypeIcon size={14} className="text-ink-dim shrink-0" aria-hidden="true" />
            <span className="truncate text-sm">{entry.name}</span>
        </div>
    );
}

/**
 * Toggles the visibility of the selected entry's node. The choice is stored as
 * an override (keyed by the node's document and index) so it takes precedence
 * over animation and interactivity changes to `node.visible`.
 */
function VisibilityButton({ node }) {
    const key = `${node.ownerDocument.documentId}:${node.gltfObjectIndex}`;
    const override = useViewerStore((state) => state.selection.visibilityOverrides[key]);
    const visible = override === undefined;

    return (
        <button
            type="button"
            aria-label={visible ? "Node is visible" : "Node is hidden"}
            title={visible ? "Node is visible" : "Node is hidden"}
            onClick={() => {
                const next = !visible;
                setViewerState((state) => {
                    const nextOverrides = { ...state.selection.visibilityOverrides };
                    if (next) {
                        // Eye on: drop the override so visibility follows the glTF.
                        delete nextOverrides[key];
                    } else {
                        // Eye off: force the node hidden.
                        nextOverrides[key] = false;
                    }
                    return {
                        selection: { ...state.selection, visibilityOverrides: nextOverrides }
                    };
                });
            }}
            className="text-accent hover:text-accent-hover shrink-0 rounded transition-colors"
        >
            {visible ? (
                <Eye size={16} aria-hidden="true" />
            ) : (
                <EyeOff size={16} aria-hidden="true" />
            )}
        </button>
    );
}

function toSrgb(value) {
    return value <= 0.0031308 ? 12.92 * value : 1.055 * Math.pow(value, 1 / 2.4) - 0.055;
}

/** A small swatch showing a linear glTF color converted to sRGB. */
function ColorSwatch({ color }) {
    const [r, g, b] = color;
    const a = color.length > 3 ? color[3] : 1;
    const backgroundColor = `rgba(${Math.round(toSrgb(r) * 255)}, ${Math.round(
        toSrgb(g) * 255
    )}, ${Math.round(toSrgb(b) * 255)}, ${a})`;
    return (
        <span
            role="img"
            aria-label={`Color ${formatVectorFull(color)}`}
            className="border-ink/40 size-3.5 shrink-0 rounded-sm border"
            style={{ backgroundColor }}
            title={formatVectorFull(color)}
        />
    );
}

// Two decimals, without a "-0.00" for values that round to zero.
function formatComponent(value) {
    const fixed = value.toFixed(2);
    return Number(fixed) === 0 ? "0.00" : fixed;
}

const AXES = ["x", "y", "z", "w"];

// Euler angles in degrees for a unit quaternion [x, y, z, w], applied in XYZ
// order (the convention three.js uses by default). glTF itself only stores the
// quaternion; this is a reading aid.
function quaternionToEulerDegrees(quaternion) {
    const length = Math.hypot(...quaternion) || 1;
    const [x, y, z, w] = quaternion.map((item) => item / length);
    const m11 = 1 - 2 * (y * y + z * z);
    const m12 = 2 * (x * y - z * w);
    const m13 = 2 * (x * z + y * w);
    const m22 = 1 - 2 * (x * x + z * z);
    const m23 = 2 * (y * z - x * w);
    const m32 = 2 * (y * z + x * w);
    const m33 = 1 - 2 * (x * x + y * y);
    const pitch = Math.asin(Math.max(-1, Math.min(1, m13)));
    const [roll, yaw] =
        Math.abs(m13) < 0.9999999
            ? [Math.atan2(-m23, m33), Math.atan2(-m12, m11)]
            : [Math.atan2(m32, m22), 0];
    return [roll, pitch, yaw].map((angle) => (angle * 180) / Math.PI);
}

// One line of vector components, each in its own right-aligned cell so that
// components line up across rows. Vectors of two to four components get faint
// axis labels. `cells` pads the line to that many cells, so a shorter line
// lines up with a longer one above it.
function VectorLine({ components, suffix = "", cells = components.length, title }) {
    const labelled = components.length >= 2 && components.length <= 4;
    return (
        <span className="flex flex-wrap justify-end gap-x-1.5" title={title}>
            {components.map((item, index) => (
                <span key={index} className="inline-flex min-w-11 justify-end gap-1">
                    {labelled && <span className="text-ink/40">{AXES[index]}</span>}
                    <span>
                        {formatComponent(item)}
                        {suffix}
                    </span>
                </span>
            ))}
            {Array.from({ length: cells - components.length }, (_, index) => (
                <span key={`pad${index}`} className="min-w-11" aria-hidden="true" />
            ))}
        </span>
    );
}

// A vector value; a rotation quaternion also gets its Euler angles below it.
function VectorValue({ name, value }) {
    const isRotation = value.length === 4 && name.toLowerCase().includes("rotation");
    return (
        <span className="text-ink/70 flex flex-col items-end text-xs tabular-nums">
            <VectorLine components={value} title={formatVectorFull(value)} />
            {isRotation && (
                <VectorLine
                    components={quaternionToEulerDegrees(value)}
                    suffix="°"
                    cells={4}
                    title="Euler angles in degrees, XYZ order"
                />
            )}
        </span>
    );
}

function formatScalar(value) {
    return typeof value === "number" ? Number(value.toFixed(2)).toString() : String(value);
}

function formatVectorFull(value) {
    return `[${value.join("; ")}]`;
}

/** A set of grouped values, one group per generic / metallic-roughness / extension. */
function GroupedProps({ values }) {
    return (
        <div className="flex flex-col gap-3">
            {Object.entries(values).map(([group, props]) => (
                <PropsGroup key={group} name={group} props={props} header={group !== "generic"} />
            ))}
        </div>
    );
}

function PropsGroup({ name, props, header = true }) {
    return (
        <div className="flex flex-col gap-0.5">
            {header && (
                <p className="text-ink/70 text-xs font-medium uppercase tracking-wide">
                    {canonicalExtensionName(name) ?? canonicalPropName(name)}
                </p>
            )}
            <div className="flex flex-col gap-0.5">
                {Object.entries(props).map(([key, value]) => (
                    <PropsValue key={key} name={key} value={value} />
                ))}
            </div>
        </div>
    );
}

// Whether a vector prop name denotes a color. Vector-valued factors and anything
// named *color* are colors; velocities, positions, etc. are not.
function isColorName(name) {
    const lower = name.toLowerCase();
    return lower.includes("color") || lower.endsWith("factor");
}

function isNodeReference(value) {
    return value !== null && typeof value === "object" && value.kind === "node";
}

function PropsValue({ name, value }) {
    return (
        <div className="flex items-center justify-between gap-1 px-2">
            <span className="font-light text-sm" title={name}>
                {canonicalPropName(name)}
            </span>
            {renderValue(name, value)}
        </div>
    );
}

// The value part of a PropsValue row: a node link, a colour swatch, or text.
function renderValue(name, value) {
    if (isNodeReference(value)) {
        return <NodeLink value={value} />;
    }

    const isVector = Array.isArray(value) && value.every((item) => typeof item === "number");
    const isColor = isVector && (value.length === 3 || value.length === 4) && isColorName(name);

    if (isColor) {
        return <ColorSwatch color={value} />;
    }

    if (isVector && value.length > 0) {
        return <VectorValue name={name} value={value} />;
    }

    return (
        <span
            className="text-ink/70 text-xs text-end whitespace-pre-line tabular-nums"
            title={typeof value === "number" ? String(value) : undefined}
        >
            {formatScalar(value)}
        </span>
    );
}

// A clickable reference to a node (e.g. a joint's connected node).
function NodeLink({ value }) {
    const nodeTree = useViewerStore((state) => state.published.nodeTree);
    const expandedKeys = useViewerStore((state) => state.sceneTree.expandedKeys);

    const select = () => {
        if (value.node === undefined) {
            return;
        }
        const found = findEntryByFocus(nodeTree, value.node);
        if (found !== undefined) {
            updateSceneTree({
                mode: "nodes",
                selectedEntry: found.entry,
                expandedKeys: [...new Set([...expandedKeys, ...found.ancestors])]
            });
        }
    };

    return (
        <button
            type="button"
            onClick={select}
            className="text-accent hover:underline inline-flex items-center gap-1 text-sm"
        >
            <Link size={12} className="shrink-0" aria-hidden="true" />
            {value.label}
        </button>
    );
}

/**
 * One collapsible details box: a type + name header, optional texture previews,
 * and grouped values.
 */
function DetailBox({ box, open, onToggle }) {
    const Icon = BOX_ICONS[box.type] ?? Folder;

    return (
        <div className="border-ink/15 rounded-md border">
            <button
                type="button"
                aria-expanded={open}
                onClick={onToggle}
                className="focus-visible:outline-accent flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left transition-colors hover:bg-card focus-visible:outline"
            >
                <Icon size={14} className="text-ink-dim shrink-0" aria-hidden="true" />
                <span className="flex min-w-0 flex-1 flex-col">
                    <span className="text-ink/70 text-xs">
                        {box.type}
                        {box.index !== undefined && ` #${box.index}`}
                    </span>
                    {box.name !== undefined && (
                        <span className="truncate font-light">{box.name}</span>
                    )}
                </span>
                <ChevronDown
                    size={16}
                    aria-hidden="true"
                    className={`shrink-0 motion-safe:transition-transform ${open ? "" : "rotate-90"}`}
                />
            </button>

            {open && (
                <div className="px-2 pb-1.5">
                    {box.previews !== undefined && box.previews.length > 0 && (
                        <div className="p-1.5 flex flex-wrap gap-2">
                            {box.previews.map((preview) => (
                                <div key={preview.label} className="flex w-14 flex-col gap-0.5">
                                    <img
                                        src={preview.src}
                                        alt={preview.label}
                                        className="h-14 w-14 rounded-md object-contain border border-ink/20"
                                        style={{
                                            imageRendering: preview.nearest
                                                ? "pixelated"
                                                : undefined,
                                            filter: preview.channel
                                                ? `url(#texture-${preview.channel}-channel)`
                                                : undefined
                                        }}
                                    />
                                    <p
                                        className="text-ink/70 text-center text-[10px]"
                                        title={preview.label}
                                    >
                                        {preview.label}
                                    </p>
                                </div>
                            ))}
                        </div>
                    )}
                    <GroupedProps values={box.values} />
                </div>
            )}
        </div>
    );
}

/**
 * A collapsible tree of the scene's nodes, or of its external assets, switchable
 * with a segmented control. The selected entry's details are shown below the tree.
 */
export function SceneTab() {
    const mode = useViewerStore((state) => state.sceneTree.mode);
    const selectedEntry = useViewerStore((state) => state.sceneTree.selectedEntry);
    const expandedKeys = useViewerStore((state) => state.sceneTree.expandedKeys);
    const collapsedBoxes = useViewerStore((state) => state.sceneTree.collapsedBoxes);
    const nodeTree = useViewerStore((state) => state.published.nodeTree);
    const assetTree = useViewerStore((state) => state.published.assetTree);
    const focusedNode = useViewerStore((state) => state.selection.focusedNode);
    const tree = mode === "nodes" ? nodeTree : assetTree;
    const expandedSet = new Set(expandedKeys);
    const hasExternalAssets = assetTree.length > 0;

    // Double-clicking a node in the viewer selects it here, revealing its ancestors.
    useEffect(() => {
        if (focusedNode === undefined) {
            return;
        }
        const found = findEntryByFocus(nodeTree, focusedNode);
        if (found !== undefined) {
            const base = mode === "nodes" ? expandedKeys : nodeTree.map((entry) => entry.key);
            updateSceneTree({
                mode: "nodes",
                selectedEntry: found.entry,
                expandedKeys: [...new Set([...base, ...found.ancestors])]
            });
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [focusedNode]);

    const switchMode = (next) => {
        if (next === mode) return;
        const nextTree = next === "nodes" ? nodeTree : assetTree;
        updateSceneTree({
            mode: next,
            selectedEntry: undefined,
            expandedKeys: nextTree.map((entry) => entry.key)
        });
    };

    const toggleExpand = (key) => {
        const next = new Set(expandedKeys);
        if (next.has(key)) {
            next.delete(key);
        } else {
            next.add(key);
        }
        updateSceneTree({ expandedKeys: [...next] });
    };

    const toggleBox = (key) => {
        updateSceneTree({
            collapsedBoxes: collapsedBoxes.includes(key)
                ? collapsedBoxes.filter((item) => item !== key)
                : [...collapsedBoxes, key]
        });
    };

    const selectedMeta = useLiveMeta(selectedEntry, mode === "nodes");

    const SelectedTypeIcon =
        selectedEntry === undefined ? null : (TYPE_ICONS[selectedEntry.meta.type] ?? Folder);

    return (
        <>
            <svg width="0" height="0" className="absolute" aria-hidden="true">
                <defs>
                    <filter id="texture-r-channel">
                        <feColorMatrix
                            type="matrix"
                            values="1 0 0 0 0 1 0 0 0 0 1 0 0 0 0 0 0 0 1 0"
                        />
                    </filter>
                    <filter id="texture-g-channel">
                        <feColorMatrix
                            type="matrix"
                            values="0 1 0 0 0 0 1 0 0 0 0 1 0 0 0 0 0 0 1 0"
                        />
                    </filter>
                    <filter id="texture-gb-channel">
                        <feColorMatrix
                            type="matrix"
                            values="0 0 0 0 0 0 1 0 0 0 0 0 1 0 0 0 0 0 1 0"
                        />
                    </filter>
                    <filter id="texture-a-channel">
                        <feColorMatrix
                            type="matrix"
                            values="0 0 0 1 0 0 0 0 1 0 0 0 0 1 0 0 0 0 1 0"
                        />
                    </filter>
                </defs>
            </svg>
            {hasExternalAssets && (
                <Field>
                    <SegmentedControl
                        label="Tree view"
                        options={[
                            { label: "Nodes", value: "nodes" },
                            { label: "Assets", value: "assets" }
                        ]}
                        value={mode}
                        onChange={switchMode}
                    />
                </Field>
            )}

            {tree.length === 0 ? (
                <p className="text-ink-dim text-sm">
                    {mode === "nodes"
                        ? "No nodes in this scene."
                        : "No external assets in this scene."}
                </p>
            ) : (
                <div className="border-ink/15 max-h-[50vh] overflow-auto rounded-md border">
                    {/* As wide as the widest row, so every stripe spans the same width. */}
                    <div className="flex w-max min-w-full flex-col">
                        {visibleRows(tree, expandedSet).map(({ entry, depth }, index) => (
                            <TreeRow
                                key={entry.key}
                                entry={entry}
                                depth={depth}
                                striped={index % 2 === 1}
                                selected={entry.key === selectedEntry?.key}
                                expanded={expandedSet.has(entry.key)}
                                onToggleExpand={toggleExpand}
                                onSelect={(entry) => updateSceneTree({ selectedEntry: entry })}
                            />
                        ))}
                    </div>
                </div>
            )}

            <div
                className="text-ink/50 flex items-center justify-end gap-1.5 text-xs"
                title="Double click to focus node"
            >
                <MousePointerClick size={12} aria-hidden="true" />
                <span>Focus node</span>
            </div>

            {selectedEntry !== undefined && (
                <div className="flex flex-col gap-3 border-t border-ink/20 pt-4">
                    <div className="flex flex-col gap-1">
                        <div className="flex items-center gap-2">
                            {SelectedTypeIcon && (
                                <SelectedTypeIcon
                                    size={16}
                                    className="text-ink-dim shrink-0"
                                    aria-hidden="true"
                                />
                            )}
                            <h3
                                className="min-w-0 flex-1 truncate font-medium flex gap-2"
                                title={selectedEntry.name}
                            >
                                <div className="truncate">{selectedEntry.name}</div>
                                {selectedEntry.index !== undefined && (
                                    <div className="text-ink/70">#{selectedEntry.index}</div>
                                )}
                            </h3>
                            {selectedEntry.focus !== undefined && (
                                <VisibilityButton
                                    key={selectedEntry.key}
                                    node={selectedEntry.focus}
                                />
                            )}
                        </div>
                        {selectedEntry.uid !== undefined && (
                            <p className="flex items-center gap-1.5">
                                <Link
                                    size={12}
                                    className="text-ink-dim shrink-0"
                                    aria-hidden="true"
                                />
                                <span className="text-ink-dim truncate font-mono text-xs">
                                    {selectedEntry.uid}
                                </span>
                            </p>
                        )}
                    </div>
                    {selectedMeta.boxes.length > 0 && (
                        <div className="flex flex-col gap-1">
                            {selectedMeta.boxes.map((box) => (
                                <DetailBox
                                    key={box.key}
                                    box={box}
                                    open={!collapsedBoxes.includes(box.key)}
                                    onToggle={() => toggleBox(box.key)}
                                />
                            ))}
                        </div>
                    )}
                    {selectedEntry.meta.extras != null &&
                        Object.keys(selectedEntry.meta.extras).length > 0 && (
                            <div className="flex flex-col gap-1">
                                <p className="text-sm font-medium">Extras</p>
                                <JsonTree data={selectedEntry.meta.extras} />
                            </div>
                        )}
                </div>
            )}
        </>
    );
}
