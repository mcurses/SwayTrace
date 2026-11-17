/**
 * E63.6 — what leaving the editor does. Every way out (the Exit button,
 * the menu's editor toggle, keys, the agent facade) asks this one function.
 *
 * - `working`: drive the editor's track as stored (after saving it, or the
 *   stored version when the changes are discarded).
 * - `before`: the editor's track is not stored, so go back to the track that
 *   was being driven when the editor opened.
 */
export type ExitChoice = 'save' | 'discard';

export interface ExitSituation {
    /** The editor holds changes that are not in storage. */
    dirty: boolean;
    /** The editor's track holds nothing a creator made (see isEmptyTrackBundle). */
    empty: boolean;
    /** A track with the editor's id is in storage. */
    stored: boolean;
}

export type ExitStep =
    | { kind: 'ask' }
    | { kind: 'leave'; save: boolean; destination: 'working' | 'before' };

export function planExit(s: ExitSituation, choice?: ExitChoice): ExitStep {
    // An empty track that was never stored has nothing worth keeping; saving
    // it would only add a "New Track" entry.
    const nothingToLose = !s.dirty || (s.empty && !s.stored);
    if (nothingToLose) {
        return { kind: 'leave', save: false, destination: s.stored ? 'working' : 'before' };
    }
    if (choice === 'save') return { kind: 'leave', save: true, destination: 'working' };
    if (choice === 'discard') return { kind: 'leave', save: false, destination: s.stored ? 'working' : 'before' };
    return { kind: 'ask' };
}
