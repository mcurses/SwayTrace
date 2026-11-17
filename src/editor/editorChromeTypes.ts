import type { TrackIssue } from './trackValidation';
// E16 — types shared between the legacy imperative EditorUI and the
// React EditorChromeAdapter. Once the legacy file is gone (S5) these
// types live here alone.
export type EditorTool = 'pen' | 'select' | 'finish' | 'decor' | 'brush' | 'mountain';

// Hotkeys (lowercase) — F is reserved for fit-all (story 8.1).
export const TOOL_HOTKEYS: Record<EditorTool, string> = {
    pen: 'P',
    select: 'V',
    finish: 'L',
    decor: 'D',
    brush: 'R',
    mountain: 'M',
};

export interface MountainSettings {
    baseLayer: number;
    peakLayer: number;
    baseRadius: number;
    spacing: number;
    // E21.1 — vertical step between rings, in layers. Default 1.
    layerGap: number;
    // P035 — color gradient hex strings stamped onto new mountains.
    baseColor: string;
    peakColor: string;
    // P042 — peak-shrink rate [0, 1]. 0 = cylinder, 0.75 = legacy
    // default cone, 1 = sharp peak.
    steepness: number;
}

/** E45.4 — selection stats for sliced-model features. */
export interface SelectedModelStats {
    count: number;
    scale: number | null;      // null = values differ across selection
    yawDeg: number | null;
    baseLayer: number | null;
    layerGap: number | null;
    /** Source file name; null when absent or multi-selection. */
    sourceName: string | null;
    /** Per-slice swatches; null unless exactly one feature is selected. */
    slices: { fillCss: string }[] | null;
    /** Stored import params (single selection) — seeds "Re-slice…". */
    importParams: Record<string, unknown> | null;
}

export interface SelectedMountainStats {
    count: number;
    baseLayer: number | null;  // null = values differ across selection
    peakLayer: number | null;
    baseRadius: number | null;
    seed: number | null;
    // E21.1 — null = values differ across selection.
    layerGap: number | null;
    // P035 — null = values differ across selection.
    baseColor: string | null;
    peakColor: string | null;
    // P042 — null = values differ across selection.
    steepness: number | null;
}

// 16.1 — public surface the EditorManager calls into. Both the legacy
// imperative `EditorUI` and the React `EditorChromeAdapter` implement
// it, so the DI slot can accept either while the migration is in
// flight. Once S5 deletes the legacy class, this interface stays as
// the contract.
export interface IEditorChrome {
    setActiveTool(tool: EditorTool): void;
    // EditorManager passes its `EditorState` instance; the chrome only
    // needs the few primitive fields it reads. Using `unknown` here
    // would push casts onto callers, so accept the structural subset.
    updateValues(state: {
        defaultWidth: number;
        resampleN: number;
        applyAutoShrink: boolean;
        trackName: string;
    }): void;
    updateMountainSelection(stats: SelectedMountainStats | null): void;
    // E45.4 — push sliced-model selection stats (null = none selected).
    updateModelSelection(stats: SelectedModelStats | null): void;
    updateNodeSelection(
        selectedNodeId: string | null,
        nodes: { id: string; type?: string; widthScale?: number; layer?: number; handleIn?: unknown; handleOut?: unknown }[],
    ): void;
    setSaveDirty(dirty: boolean): void;
    setUndoState(canUndo: boolean, canRedo: boolean): void;
    setNodeWidthControlEnabled(enabled: boolean): void;
    setNodeWidthControlValue(value: number): void;
    setNodeLayerControlEnabled(enabled: boolean): void;
    setNodeLayerControlValue(value: number): void;
    setSeamOverrideUI(visible: boolean, kind?: 'ramp' | 'portal', launchZVelocity?: number, rampLengthFraction?: number): void;
    // E19.1 — push current light state. `usingGlobal` = no per-track
    // override is set; `resolved` = what the renderer is actually
    // using right now (per-track if set, else global).
    setLight(resolved: { angle: number; elevation: number }, usingGlobal: boolean): void;
    /**
     * E21 — push the running day cycle so the slider tracks the sun.
     * `t` ∈ [0, 1); `auto` is false when the slider has been dragged
     * (auto-cycle paused).
     */
    setDayCycle(t: number, auto: boolean): void;
    // E20.3 — push the current track's background layer stack so the
    // editor panel can render it.
    setBackgroundLayers(layers: import('./EditorState').BackgroundLayer[]): void;
    // E32.5 — push the current track's layer list so the layer panel can render.
    setLayers(layers: number[], bundleId: string): void;
    // E63.6 — open or close the exit question.
    setExitPrompt(open: boolean): void;
    // E63.3 — what is wrong with the track, shown in plain words.
    setTrackIssues(issues: TrackIssue[]): void;
    // E63.7 — ask a yes/no question in the app's own dialog; resolves false when dismissed.
    askConfirm(request: import('./confirmCopy').ConfirmRequest): Promise<boolean>;
    // E63.7 — open (info) or close (null) the bridge wizard dialog.
    setBridgeWizard(info: { nodeCount: number; defaultLayer: number } | null): void;
    // E63.5 — offer unsaved work from an earlier session (null closes the question).
    setDraftPrompt(info: { trackName: string; savedAt: number } | null): void;
    // S63.9 — the publish dialog's state (null closes it).
    setPublishDialog(state: import('./trackPublish').PublishDialogState | null): void;
    show(): void;
    hide(): void;
    destroy(): void;
}

export type IEditorChromeCtor = new (callbacks: EditorUICallbacks) => IEditorChrome;

export interface EditorUICallbacks {
    onToolChange: (tool: EditorTool) => void;
    onWidthChange: (width: number) => void;
    onResampleChange: (n: number) => void;
    onAutoShrinkToggle: (enabled: boolean) => void;
    onNodeWidthChange: (value: number) => void;
    onNodeLayerChange: (value: number) => void;
    // E18.3 — portal/ramp kind retired; the toggle is gone from the UI
    // and EditorManager no longer wires this callback. Field kept on
    // SeamOverride for one release so existing bundles round-trip.
    onSeamLaunchVelocityChange: (value: number) => void;
    // E18.2 — slider in the React NodePanel drives this; EditorManager
    // writes it onto the seam override and commits one history entry
    // per drag end.
    onSeamRampLengthChange: (value: number) => void;
    onDeepBackgroundChange: (config: { layer: number; sprite: string; depth: number } | undefined) => void;
    onTrackNameChange: (name: string) => void;
    // E63.6 — Test drives the track as it is, without saving. Exit leaves
    // the editor (asking first when there are unsaved changes);
    // onExitChoice is the answer to that question.
    onTest: () => void;
    onExit: () => void;
    onExitChoice: (choice: 'save' | 'discard' | 'stay') => void;
    // E63.7 — bridge wizard dialog: Build bridge, Cancel, and the "Make this a bridge" button on the issues list.
    onBridgeWizardSubmit: (options: import('./bridgeWizard').BridgeWizardOptions) => void;
    onBridgeWizardCancel: () => void;
    onMakeBridge: () => void;
    // E63.5 — answer to the restore question.
    onDraftChoice: (choice: 'restore' | 'discard') => void;
    // S63.9 — Publish in the action bar, and the publish dialog's buttons.
    onPublish: () => void;
    onPublishConfirm: () => void;
    onPublishSignIn: (provider: string) => void;
    onPublishClose: () => void;
    onSave: () => void;
    onExport: () => void;
    onImport: (file: File) => void;
    onRebuildFromCenterline: () => void;
    onUndo: () => void;
    onRedo: () => void;
    onMountainSettingsChange: (settings: MountainSettings) => void;
    // E19.1 — push a per-track light override (undefined ⇒ clear,
    // falling back to the global default in localStorage).
    onLightChange: (light: { angle: number; elevation: number } | undefined) => void;
    // E19.1 — overwrite the global default in localStorage and clear
    // the per-track override so the track uses the new global.
    onSaveLightAsGlobalDefault: (light: { angle: number; elevation: number }) => void;
    /**
     * E21 — day-cycle override. `t` is the time-of-day in [0, 1)
     * (0 = midnight, 0.5 = noon). Pass `null` to release the override
     * and resume the auto cycle.
     */
    onTimeOfDayChange: (t: number | null) => void;
    // E20.3/4 — background layer authoring. Add appends a default
    // entry; update patches one field; reorder moves to a new index;
    // remove drops by id; loadPreset replaces the list with a preset's
    // entries (overwrites whatever was there).
    onBackgroundLayerAdd: () => void;
    onBackgroundLayerUpdate: (id: string, patch: Partial<import('./EditorState').BackgroundLayer>) => void;
    onBackgroundLayerRemove: (id: string) => void;
    onBackgroundLayerReorder: (id: string, toIndex: number) => void;
    onLoadBackgroundPreset: (name: string) => void;
    // 15.5 — edits to a non-empty set of *selected* mountains (single or
    // bulk). The EditorManager applies the change to every selected
    // mountain and commits one history entry per edit.
    onSelectedMountainsEdit: (field: 'baseLayer' | 'peakLayer' | 'baseRadius' | 'seed' | 'layerGap' | 'steepness', value: number) => void;
    // P035 — color gradient edits on selected mountains. Hex string
    // (e.g. "#3f5e3d"). EditorManager mirrors the per-field path:
    // walks the selection, sets the field, commits one history entry.
    onSelectedMountainsColorEdit: (field: 'baseColor' | 'peakColor', value: string) => void;
    /**
     * E24.4 — force a re-bake of the per-track point-light night
     * lighting. The chrome button is the only entry point when the
     * prior bake exceeded the 200ms auto-threshold (cached in
     * localStorage); otherwise it's still useful for "refresh after
     * placing decorations / editing bridge geometry".
     */
    onRebakeLighting: () => void;
    // E32.5 — sprite palette pick
    onSpritePick: (entry: { src: string; label: string; defaultScale: number } | null) => void;
    /**
     * E45.4 — model import dialog places a freshly sliced feature.
     * EditorManager drops it at the viewport center, selected.
     */
    onModelFeaturePlace: (feature: import('./EditorState').SlicedModelFeature) => void;
    // E45.4 — Inspector edits on selected sliced-model features.
    onSelectedModelsEdit: (field: 'scale' | 'yawDeg' | 'baseLayer' | 'layerGap', value: number) => void;
    onSelectedModelSliceColorEdit: (sliceIndex: number, hex: string) => void;
}
