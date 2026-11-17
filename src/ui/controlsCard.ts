/**
 * E61.2 — what the first-run controls card says and when it shows.
 *
 * The rows are generated from the real key bindings so the card cannot
 * drift from the game. Boost has no row key: it fires on its own
 * whenever there is charge (Player.updateBoost), so no key is promised.
 */
import { Action, DEFAULT_BINDINGS } from '../input/Controls';

export type ControlsDevice = 'keyboard' | 'touch';

export interface ControlRow {
    action: 'steer' | 'accelerate' | 'brake' | 'handbrake' | 'boost';
    label: string;
    /** Key caps to draw; empty when the row is prose only. */
    keys: string[];
}

export const CONTROLS_SEEN_KEY = 'swaytrace.controlsSeen.v1';

type SeenStorage = Pick<Storage, 'getItem' | 'setItem'> | null | undefined;

const KEY_LABELS: Record<string, string> = {
    ArrowUp: '↑',
    ArrowDown: '↓',
    ArrowLeft: '←',
    ArrowRight: '→',
    Space: 'Space',
    ShiftLeft: 'Left Shift',
    ShiftRight: 'Right Shift',
    ControlLeft: 'Left Ctrl',
    ControlRight: 'Right Ctrl',
    Enter: 'Enter',
    Escape: 'Esc',
};

export function keyLabel(code: string): string {
    if (KEY_LABELS[code]) return KEY_LABELS[code];
    if (code.startsWith('Key')) return code.slice(3);
    if (code.startsWith('Digit')) return code.slice(5);
    return code;
}

const DRIVE_ACTIONS: Action[] = ['ACCELERATE', 'BRAKE', 'LEFT', 'RIGHT', 'HANDBRAKE'];

/** True for a key that drives the car (used to dismiss the card on first input). */
export function isDriveKey(code: string, bindings: Record<Action, string[]> = DEFAULT_BINDINGS): boolean {
    return DRIVE_ACTIONS.some(action => bindings[action].includes(code));
}

export function controlRows(
    device: ControlsDevice,
    bindings: Record<Action, string[]> = DEFAULT_BINDINGS,
): ControlRow[] {
    const boost: ControlRow = {
        action: 'boost',
        label: 'Boost fires on its own when the bar has charge. Drifting fills it.',
        keys: [],
    };
    if (device === 'touch') {
        return [
            { action: 'steer', label: 'Right thumb: drag anywhere on the right half. The car drives where you push.', keys: [] },
            { action: 'handbrake', label: 'Left thumb: hold the red HB button in a corner to drift.', keys: [] },
            boost,
        ];
    }
    const keys = (...actions: Action[]) => actions.flatMap(a => bindings[a].map(keyLabel));
    return [
        { action: 'steer', label: 'Steer', keys: keys('LEFT', 'RIGHT') },
        { action: 'accelerate', label: 'Accelerate', keys: keys('ACCELERATE') },
        { action: 'brake', label: 'Brake / reverse', keys: keys('BRAKE') },
        { action: 'handbrake', label: 'Handbrake: hold in a corner to drift', keys: keys('HANDBRAKE') },
        boost,
    ];
}

export function shouldShowControlsCard(storage: SeenStorage): boolean {
    if (!storage) return true;
    try {
        return storage.getItem(CONTROLS_SEEN_KEY) !== '1';
    } catch {
        return true;
    }
}

export function markControlsSeen(storage: SeenStorage): void {
    if (!storage) return;
    try {
        storage.setItem(CONTROLS_SEEN_KEY, '1');
    } catch {
        // Private mode or blocked storage: the card simply shows again next visit.
    }
}

/** The browser's storage, or null where it is blocked or absent. */
export function browserStorage(): SeenStorage {
    try {
        return typeof window !== 'undefined' ? window.localStorage : null;
    } catch {
        return null;
    }
}

/**
 * E64.4 — the card shows while it has not been dismissed, in play mode,
 * and only while the menu is closed: it comes back when the menu closes.
 */
export function controlsCardVisible(s: { open: boolean; inPlay: boolean; menuOpen: boolean }): boolean {
    return s.open && s.inPlay && !s.menuOpen;
}
