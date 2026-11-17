/**
 * E63.8 — which editor controls are "advanced" (hidden until the creator
 * flips "Show advanced"), and the remembered state of that switch.
 * One small list; the panels ask `isControlShown` instead of deciding alone.
 */

export const SHOW_ADVANCED_KEY = 'editor.showAdvanced';

/** Controls that are always visible. */
export const EVERYDAY_CONTROLS = [
    'trackName', 'width', 'startLine', 'bridge', 'mountains', 'decorations',
] as const;

/** Expert controls, shown only with "Show advanced" on. */
export const ADVANCED_CONTROLS = [
    'resampleN', 'autoShrink', 'seamValues', 'deepBackground', 'backgroundLayers',
    'lighting', 'dayCycle', 'rebuildFromCenterline', 'rebakeLighting', 'modelImport',
] as const;

export type EverydayControlId = typeof EVERYDAY_CONTROLS[number];
export type AdvancedControlId = typeof ADVANCED_CONTROLS[number];
export type ControlId = EverydayControlId | AdvancedControlId;

export const CONTROL_IDS: readonly ControlId[] = [...EVERYDAY_CONTROLS, ...ADVANCED_CONTROLS];

export function isAdvancedControl(id: ControlId): boolean {
    return (ADVANCED_CONTROLS as readonly string[]).includes(id);
}

export function isControlShown(id: ControlId, showAdvanced: boolean): boolean {
    return showAdvanced || !isAdvancedControl(id);
}

export interface AdvancedStorage {
    getItem(key: string): string | null;
    setItem(key: string, value: string): void;
}

/** Off unless the stored value is exactly '1'; unusable storage means off. */
export function loadShowAdvanced(storage: AdvancedStorage | null): boolean {
    if (!storage) return false;
    try {
        return storage.getItem(SHOW_ADVANCED_KEY) === '1';
    } catch {
        return false;
    }
}

export function saveShowAdvanced(storage: AdvancedStorage | null, on: boolean): void {
    if (!storage) return;
    try {
        storage.setItem(SHOW_ADVANCED_KEY, on ? '1' : '0');
    } catch {
        // Not remembered this time; the switch still works for this session.
    }
}

/** The browser's localStorage, or null where it is unavailable. */
export function browserAdvancedStorage(): AdvancedStorage | null {
    try {
        return typeof localStorage === 'undefined' ? null : localStorage;
    } catch {
        return null;
    }
}
