import type { TrackBundle } from './EditorState';

/**
 * E63.6 — the editor's unsaved track while it is being test driven.
 *
 * Only the play side reads it (through Integrations.getPlayableTrackBundle
 * and the playable track list); storage, the track manager and publishing
 * never see it. ModeCoordinator decides when a test drive starts and ends;
 * TrackLifecycle sets and clears this copy on its behalf. Nothing here is
 * written to browser storage.
 */
let copy: TrackBundle | null = null;

export const TestDriveCopy = {
    set(bundle: TrackBundle): void {
        copy = bundle;
    },
    clear(): void {
        copy = null;
    },
    get(): TrackBundle | null {
        return copy;
    },
    /** The copy when it is the track with this id, else null. */
    forId(id: string): TrackBundle | null {
        return copy && copy.id === id ? copy : null;
    },
};
