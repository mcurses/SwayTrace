import { Mode } from '../mode/ModeManager';

export type UiMode = 'play' | 'build';

/**
 * E61.2 — the UI's view of the game mode. `Mode` is a numeric enum, so
 * turning it into a string and comparing with 'play' is never true
 * after the first mode change (that kept Esc from opening the menu
 * again once the editor had been visited).
 */
export function uiModeOf(mode: Mode | null | undefined): UiMode {
    return mode === Mode.Build ? 'build' : 'play';
}
