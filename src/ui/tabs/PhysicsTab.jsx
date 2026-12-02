import { Pause, Play, StepForward } from "lucide-react";
import { commands } from "../../logic/commands.js";
import { updateConfigEntry, updateSelection, useViewerStore } from "../store.js";
import {
    Field,
    OutlineButton,
    PlaybackControls,
    SectionLabel,
    Select,
    Switch
} from "../controls.jsx";

export function PhysicsTab() {
    const debug = useViewerStore((state) => state.config.physicsDebug);
    const colliderShapes = useViewerStore((state) => state.config.debugShapes.allShapes);
    const physicsState = useViewerStore((state) => state.selection.physicsState);
    const physicsEngineVersion = useViewerStore((state) => state.published.physicsEngineVersion);
    const physxLabel = `Nvidia PhysX${physicsEngineVersion !== undefined ? ` ${physicsEngineVersion}` : ""}`;

    return (
        <>
            <PlaybackControls
                active={physicsState}
                onText="Pause"
                offText="Play"
                onIcon={<Pause size={16} aria-hidden="true" />}
                offIcon={<Play size={16} aria-hidden="true" />}
                onToggle={(on) => {
                    updateSelection({ physicsState: on });
                }}
                onReset={() => commands.physicsResetChanged()}
            />

            <OutlineButton
                disabled={physicsState}
                className="disabled:opacity-50 disabled:cursor-not-allowed"
                onClick={() => commands.physicsStepChanged()}
            >
                <StepForward size={16} aria-hidden="true" />
                Step
            </OutlineButton>

            <Field label="Physics Engine">
                <Select
                    value={debug.engine}
                    onChange={(value) => {
                        updateConfigEntry("physicsDebug", { engine: value });
                    }}
                >
                    <option value="nvidia-physx">{physxLabel}</option>
                </Select>
            </Field>

            <SectionLabel>Inspection</SectionLabel>
            <div className="mb-4 flex flex-col items-start gap-2">
                <Switch
                    checked={colliderShapes}
                    onChange={(checked) => {
                        // One switch drives both the shape-debug pass and the
                        // physics collider visualisation.
                        updateConfigEntry("debugShapes", { allShapes: checked });
                        updateConfigEntry("physicsDebug", { colliders: checked });
                    }}
                >
                    Collider Shapes
                </Switch>
                <Switch
                    checked={debug.joints}
                    onChange={(checked) => {
                        updateConfigEntry("physicsDebug", { joints: checked });
                    }}
                >
                    Joint Gizmos
                </Switch>
            </div>
        </>
    );
}
