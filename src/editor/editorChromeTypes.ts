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
}

export interface SelectedMountainStats {
    count: number;
    baseLayer: number | null;  // null = values differ across selection
    peakLayer: number | null;
    baseRadius: number | null;
    seed: number | null;
}

export interface EditorUICallbacks {
    onToolChange: (tool: EditorTool) => void;
    onWidthChange: (width: number) => void;
    onResampleChange: (n: number) => void;
    onAutoShrinkToggle: (enabled: boolean) => void;
    onNodeWidthChange: (value: number) => void;
    onNodeLayerChange: (value: number) => void;
    onSeamKindChange: (kind: 'ramp' | 'portal') => void;
    onSeamLaunchVelocityChange: (value: number) => void;
    onDeepBackgroundChange: (config: { layer: number; sprite: string; depth: number } | undefined) => void;
    onTrackNameChange: (name: string) => void;
    onPlay: () => void;
    onSave: () => void;
    onExport: () => void;
    onImport: (file: File) => void;
    onRebuildFromCenterline: () => void;
    onShowHelp: () => void;
    onUndo: () => void;
    onRedo: () => void;
    onMountainSettingsChange: (settings: MountainSettings) => void;
    // 15.5 — edits to a non-empty set of *selected* mountains (single or
    // bulk). The EditorManager applies the change to every selected
    // mountain and commits one history entry per edit.
    onSelectedMountainsEdit: (field: 'baseLayer' | 'peakLayer' | 'baseRadius' | 'seed', value: number) => void;
}
