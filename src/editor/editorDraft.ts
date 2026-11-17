import type { TrackBundle } from './EditorState';

/**
 * E63.5 — one draft slot for unsaved editor work. The key must not start with
 * `customTracks`: track storage scans that prefix, and a draft is not a track.
 */
export const DRAFT_KEY = 'editorDraft.v1';

/** The part of localStorage the draft needs (injectable for tests). */
export interface DraftStorage {
    getItem(key: string): string | null;
    setItem(key: string, value: string): void;
    removeItem(key: string): void;
}

export interface EditorDraft {
    trackId: string;
    savedAt: number;
    bundle: TrackBundle;
}

/** True when the draft was written. A failed write is reported, never thrown. */
export function writeDraft(storage: DraftStorage, bundle: TrackBundle, savedAt: number): boolean {
    try {
        const draft: EditorDraft = { trackId: bundle.id, savedAt, bundle };
        storage.setItem(DRAFT_KEY, JSON.stringify(draft));
        return true;
    } catch {
        return false;
    }
}

/** The stored draft, or null when there is none or it cannot be read. */
export function readDraft(storage: DraftStorage): EditorDraft | null {
    try {
        const raw = storage.getItem(DRAFT_KEY);
        if (raw === null) return null;
        const parsed: unknown = JSON.parse(raw);
        if (typeof parsed !== 'object' || parsed === null) return null;
        const d = parsed as Partial<EditorDraft>;
        const b = d.bundle as Partial<TrackBundle> | undefined;
        if (typeof d.trackId !== 'string' || typeof d.savedAt !== 'number') return null;
        if (!b || typeof b !== 'object' || typeof b.id !== 'string' || typeof b.updatedAt !== 'number') return null;
        return d as EditorDraft;
    } catch {
        return null;
    }
}

export function clearDraft(storage: DraftStorage): void {
    try {
        storage.removeItem(DRAFT_KEY);
    } catch {
        // Nothing to do: a draft that cannot be removed is only offered again.
    }
}

/** The draft, only when it holds work newer than what is stored for that track. */
export function draftToOffer(draft: EditorDraft | null, stored: TrackBundle | null): EditorDraft | null {
    if (!draft) return null;
    if (stored === null) return draft;
    return stored.updatedAt < draft.bundle.updatedAt ? draft : null;
}

/**
 * Which draft, if any, to offer when the editor opens a track: the draft of
 * that very track, or the draft of a never-stored track when the editor opens
 * without a stored track (a new or template track). Never the draft of
 * another stored track.
 */
export function draftForOpening(input: {
    draft: EditorDraft | null;
    openedId: string;
    /** The track being opened is in storage. */
    openedStored: boolean;
    /** What storage holds under the draft's track id. */
    storedOfDraft: TrackBundle | null;
}): EditorDraft | null {
    const { draft } = input;
    if (!draft) return null;
    const sameTrack = draft.trackId === input.openedId;
    const orphanForNewTrack = !input.openedStored && input.storedOfDraft === null;
    if (!sameTrack && !orphanForNewTrack) return null;
    return draftToOffer(draft, input.storedOfDraft);
}
