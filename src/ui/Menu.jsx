import { useLayoutEffect, useRef } from "react";
import {
    Box,
    Braces,
    Camera,
    CircleBounce,
    Clapperboard,
    DiagramFlowHorizontal,
    Image,
    ListTree,
    ShieldCheck,
    SlidersHorizontal
} from "lucide-react";
import { useViewerStore } from "./store.js";
import { Tabs, useTabState } from "./Tabs.jsx";
import { ErrorBoundary } from "./ErrorBoundary.jsx";
import { Panel, prefersReducedMotion } from "./controls.jsx";
import { ModelsTab } from "./tabs/ModelsTab.jsx";
import { CameraTab } from "./tabs/CameraTab.jsx";
import { DisplayTab } from "./tabs/DisplayTab.jsx";
import { ValidationCounter, ValidationTab } from "./tabs/ValidationTab.jsx";
import { CreditsTab } from "./tabs/CreditsTab.jsx";
import { AnimationsTab } from "./tabs/AnimationsTab.jsx";
import { InteractivityTab } from "./tabs/InteractivityTab.jsx";
import { PhysicsTab } from "./tabs/PhysicsTab.jsx";
import { SettingsTab } from "./tabs/SettingsTab.jsx";
import { SceneTab } from "./tabs/SceneTab.jsx";

/**
 * Every tab, in rail order. `label` and `icon` serve both the rail and the
 * panel heading; `Component` renders the panel's content. Optional:
 * `visible(flags)` hides a tab the loaded asset has no use for, and `Header`
 * replaces the rail icon (e.g. with a badge).
 */
const TABS = [
    { id: "models", label: "Models", icon: Box, Component: ModelsTab },
    { id: "camera", label: "Camera", icon: Camera, Component: CameraTab },
    {
        id: "scene",
        label: "Scene",
        icon: ListTree,
        Component: SceneTab,
        visible: (flags) => flags.hasNodes
    },
    { id: "display", label: "Display", icon: Image, Component: DisplayTab },
    {
        id: "validation",
        label: "Validation",
        icon: ShieldCheck,
        Component: ValidationTab,
        Header: ValidationCounter
    },
    {
        id: "animations",
        label: "Animations",
        icon: Clapperboard,
        Component: AnimationsTab,
        visible: (flags) => flags.hasAnimations
    },
    {
        id: "interactivity",
        label: "Interactivity",
        icon: DiagramFlowHorizontal,
        Component: InteractivityTab,
        visible: (flags) => flags.hasInteractivity
    },
    {
        id: "physics",
        label: "Physics",
        icon: CircleBounce,
        Component: PhysicsTab,
        visible: (flags) => flags.hasPhysics
    },
    { id: "credits", label: "Credits", icon: Braces, Component: CreditsTab },
    { id: "settings", label: "Settings", icon: SlidersHorizontal, Component: SettingsTab }
];

/**
 * The open panel, sliding in from the right when a tab is selected.
 *
 * Driven by the animation API rather than a class so the element's own styles
 * stay the end state: if the animation never runs, the panel is simply there.
 * It animates the scroll container itself because an extra wrapper would break
 * the `min-h-full` chain the panels size themselves with.
 */
function OpenPanel({ children }) {
    const ref = useRef(null);

    useLayoutEffect(() => {
        if (prefersReducedMotion()) {
            return;
        }
        const animation = ref.current.animate(
            [
                { opacity: 0, transform: "translateX(8px)" },
                { opacity: 1, transform: "none" }
            ],
            { duration: 180, easing: "ease-out" }
        );
        return () => animation.cancel();
    }, []);

    return (
        <section ref={ref} className="grow overflow-x-hidden overflow-y-auto">
            {children}
        </section>
    );
}

/**
 * The control surface: the tab rail plus the panel of whichever tab is open.
 *
 * Takes the full screen on mobile and a fixed-width column beside the viewer
 * from `sm` up. Collapsing the open tab leaves only the rail.
 *
 * Hiding it keeps it mounted: the switches here mirror state the renderer
 * already holds, and unmounting would reset them while the render stayed as it
 * was.
 */
export function Menu({ visible }) {
    const flags = {
        hasNodes: useViewerStore((state) => state.published.hasNodes),
        hasAnimations: useViewerStore((state) => state.published.hasAnimations),
        hasPhysics: useViewerStore((state) => state.published.hasPhysics),
        // Needs both the asset's KHR_interactivity and the extension switched on.
        hasInteractivity: useViewerStore(
            (state) => state.published.hasInteractivity && state.config.extensions.interactivity
        )
    };
    const tabs = TABS.filter((tab) => tab.visible?.(flags) ?? true);
    const { activeTab, select } = useTabState(tabs.map((tab) => tab.id));
    const openTab = tabs.find((tab) => tab.id === activeTab);

    const collapsed = activeTab === null;

    const shape = () => {
        if (!visible) {
            return "hidden";
        }
        return collapsed
            ? "flex shrink-0"
            : "fixed inset-0 bg-surface z-20 flex sm:static sm:w-96 lg:w-110 sm:shrink-0";
    };

    return (
        <div className={shape()}>
            {openTab && (
                <OpenPanel key={openTab.id}>
                    <ErrorBoundary>
                        <Panel title={openTab.label} icon={openTab.icon}>
                            <openTab.Component />
                        </Panel>
                    </ErrorBoundary>
                </OpenPanel>
            )}

            <Tabs tabs={tabs} activeTab={activeTab} onSelect={select} />
        </div>
    );
}
