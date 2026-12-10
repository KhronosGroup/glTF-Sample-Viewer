import { Download, Funnel } from "lucide-react";
import { useState } from "react";

import { commands } from "../../logic/commands.js";
import { updateSelection, useViewerStore } from "../store.js";
import {
    Field,
    OutlineButton,
    Radio,
    RadioGroup,
    Select,
    SelectWithReset,
    ThumbnailSelect,
    ToggleButton
} from "../controls.jsx";

// Above this many variants the radio list is replaced by a dropdown.
const VARIANT_LIST_LIMIT = 5;

/** A value the model list can be filtered by. */
function Chip({ label, selected, disabled, onToggle }) {
    return (
        <button
            type="button"
            aria-pressed={selected}
            disabled={disabled}
            onClick={() => onToggle(label, !selected)}
            className={
                "rounded-full border px-3 py-0.5 text-sm transition-colors " +
                (disabled ? "cursor-not-allowed opacity-40 " : "cursor-pointer ") +
                (selected
                    ? "bg-accent text-ink-dim border-accent"
                    : "border-ink/60 " + (disabled ? "" : "hover:border-ink"))
            }
        >
            {label}
        </button>
    );
}

export function ModelsTab() {
    const models = useViewerStore((state) => state.published.models);
    const modelCount = useViewerStore((state) => state.published.modelCount);
    const modelTags = useViewerStore((state) => state.published.modelTags);
    const modelFlavours = useViewerStore((state) => state.published.modelFlavours);
    const disabledModelTags = useViewerStore((state) => state.published.disabledModelTags);
    const disabledModelFlavours = useViewerStore((state) => state.published.disabledModelFlavours);
    const modelThumbnails = useViewerStore((state) => state.published.modelThumbnails);
    const selectedModelTags = useViewerStore((state) => state.selection.selectedModelTags);
    const selectedModelFlavours = useViewerStore((state) => state.selection.selectedModelFlavours);
    const flavours = useViewerStore((state) => state.published.flavours);
    const scenes = useViewerStore((state) => state.published.scenes);
    const showScenes = useViewerStore((state) => state.published.showScenes);
    const defaultScene = useViewerStore((state) => state.published.defaultScene);
    const cameras = useViewerStore((state) => state.published.cameras);
    const materialVariants = useViewerStore((state) => state.published.materialVariants);
    const selectedModel = useViewerStore((state) => state.selection.selectedModel);
    const selectedModelExcluded = useViewerStore((state) => state.selection.selectedModelExcluded);
    const selectedModelIsDropped = useViewerStore(
        (state) => state.selection.selectedModelIsDropped
    );
    const selectedFlavour = useViewerStore((state) => state.selection.selectedFlavour);
    const selectedScene = useViewerStore((state) => state.selection.selectedScene);
    const selectedCamera = useViewerStore((state) => state.selection.selectedCamera);
    const selectedVariant = useViewerStore((state) => state.selection.selectedVariant);
    const hasModel = useViewerStore((state) => state.published.canExportGlb);
    const [showTags, setShowTags] = useState(false);

    const selectVariant = (value) => updateSelection({ selectedVariant: value });

    const toggleTag = (tag, enabled) => {
        commands.modelTagsChanged(
            enabled ? [...selectedModelTags, tag] : selectedModelTags.filter((item) => item !== tag)
        );
    };

    const toggleFlavour = (flavour, enabled) => {
        commands.modelFlavoursChanged(
            enabled
                ? [...selectedModelFlavours, flavour]
                : selectedModelFlavours.filter((item) => item !== flavour)
        );
    };

    return (
        <>
            <Field label="Models">
                <ThumbnailSelect
                    label="Models"
                    value={selectedModel}
                    onChange={(value) => {
                        updateSelection({ selectedModel: value });
                        commands.modelChanged(value);
                    }}
                    options={models.map((item) => ({
                        value: item,
                        label: item,
                        thumbnail: modelThumbnails[item],
                        muted: selectedModelExcluded && item === selectedModel
                    }))}
                />

                {modelTags.length > 0 && (
                    <>
                        <div className="flex items-center gap-3">
                            <ToggleButton pressed={showTags} onToggle={setShowTags}>
                                <Funnel size={16} aria-hidden="true" />
                                Filter
                            </ToggleButton>
                            {showTags && (
                                <p className="text-ink/60 text-sm">
                                    {modelCount} {modelCount === 1 ? "asset" : "assets"}
                                </p>
                            )}
                        </div>

                        {showTags && (
                            <>
                                <div className="flex flex-wrap gap-2">
                                    {modelTags.map((tag) => (
                                        <Chip
                                            key={tag}
                                            label={tag}
                                            selected={selectedModelTags.includes(tag)}
                                            disabled={disabledModelTags.includes(tag)}
                                            onToggle={toggleTag}
                                        />
                                    ))}
                                </div>

                                <div className="flex flex-wrap gap-2">
                                    {modelFlavours.map((flavour) => (
                                        <Chip
                                            key={flavour}
                                            label={flavour}
                                            selected={selectedModelFlavours.includes(flavour)}
                                            disabled={disabledModelFlavours.includes(flavour)}
                                            onToggle={toggleFlavour}
                                        />
                                    ))}
                                </div>
                            </>
                        )}
                    </>
                )}
            </Field>

            {!selectedModelIsDropped && flavours.length > 1 && (
                <Field label="Flavor">
                    <Select
                        value={selectedFlavour}
                        onChange={(value) => {
                            updateSelection({ selectedFlavour: value });
                            commands.flavourChanged(value);
                        }}
                    >
                        {flavours.map((item) => (
                            <option key={item} value={item}>
                                {item}
                            </option>
                        ))}
                    </Select>
                </Field>
            )}

            {showScenes && (
                <Field label="Scenes">
                    <SelectWithReset
                        label="Reset scene"
                        value={selectedScene}
                        defaultValue={defaultScene}
                        onChange={(value) => updateSelection({ selectedScene: value })}
                        onReset={() => updateSelection({ selectedScene: defaultScene })}
                    >
                        {scenes.map((item, index) => (
                            <option key={item.index ?? index} value={item.index}>
                                {item.title}
                            </option>
                        ))}
                    </SelectWithReset>
                </Field>
            )}

            {cameras.length > 1 && (
                <Field label="Cameras">
                    <SelectWithReset
                        label="Reset camera"
                        value={selectedCamera}
                        defaultValue={-1}
                        onChange={(value) => updateSelection({ selectedCamera: parseInt(value) })}
                        onReset={() => updateSelection({ selectedCamera: -1 })}
                    >
                        {cameras.map((item, index) => (
                            <option key={item.index ?? index} value={item.index}>
                                {item.title}
                            </option>
                        ))}
                    </SelectWithReset>
                </Field>
            )}

            {materialVariants.length > 0 && (
                <Field label="Variants">
                    {materialVariants.length >= VARIANT_LIST_LIMIT ? (
                        // A select can't be cleared, so it lists a None entry. Its
                        // value "" is no variant's name: the renderer names them all.
                        <Select
                            value={selectedVariant ?? ""}
                            onChange={(value) => selectVariant(value === "" ? null : value)}
                        >
                            <option value="">None</option>
                            {materialVariants.map((item) => (
                                <option key={item} value={item}>
                                    {item}
                                </option>
                            ))}
                        </Select>
                    ) : (
                        // Clicking the checked variant again clears it.
                        <RadioGroup label="Variants">
                            {materialVariants.map((item) => (
                                <Radio
                                    key={item}
                                    name="material-variant"
                                    value={item}
                                    checked={selectedVariant === item}
                                    onChange={selectVariant}
                                    onDeselect={() => selectVariant(null)}
                                >
                                    {item}
                                </Radio>
                            ))}
                        </RadioGroup>
                    )}
                </Field>
            )}

            {hasModel && (
                <Field label="Export">
                    <OutlineButton onClick={() => commands.exportGlb()}>
                        <Download size={16} aria-hidden="true" />
                        Download as GLB
                    </OutlineButton>
                </Field>
            )}
        </>
    );
}
