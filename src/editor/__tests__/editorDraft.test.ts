/**
 * E63.5 — unsaved work survives a closed tab: one draft slot, an autosave
 * that writes only after a change, an offer that appears only for newer work,
 * and the leave warning decision.
 */
import { describe, expect, it, jest } from '@jest/globals';
import { readFileSync } from 'fs';
import { join } from 'path';
import {
    DRAFT_KEY, clearDraft, draftForOpening, draftToOffer, readDraft, writeDraft,
    DraftStorage,
} from '../editorDraft';
import { DraftAutosave, DRAFT_INTERVAL_MS } from '../draftAutosave';
import { shouldWarnBeforeUnload } from '../../mode/editorExit';
import { Serializer } from '../Serializer';
import { ENTRY_PREFIX, INDEX_KEY, LEGACY_KEY } from '../trackStorage';
import type { TrackBundle } from '../EditorState';

class MemStorage implements DraftStorage {
    data = new Map<string, string>();
    failWrites = false;
    getItem(k: string): string | null { return this.data.has(k) ? this.data.get(k)! : null; }
    setItem(k: string, v: string): void {
        if (this.failWrites) throw new Error('QuotaExceededError');
        this.data.set(k, v);
    }
    removeItem(k: string): void { this.data.delete(k); }
}

function bundle(id: string, updatedAt: number): TrackBundle {
    return { ...Serializer.createEmptyBundle(), id, name: 'Loop', updatedAt };
}

describe('draft slot', () => {
    it('uses one key that track storage does not scan', () => {
        expect(DRAFT_KEY).toBe('editorDraft.v1');
        expect(DRAFT_KEY.startsWith('customTracks')).toBe(false);
        expect(DRAFT_KEY.startsWith(ENTRY_PREFIX)).toBe(false);
        expect([LEGACY_KEY, INDEX_KEY].includes(DRAFT_KEY)).toBe(false);
    });

    it('writes {trackId, savedAt, bundle} and reads it back', () => {
        const s = new MemStorage();
        expect(writeDraft(s, bundle('t1', 50), 1000)).toBe(true);
        const stored = JSON.parse(s.data.get(DRAFT_KEY)!);
        expect(Object.keys(stored).sort()).toEqual(['bundle', 'savedAt', 'trackId']);
        expect(readDraft(s)).toEqual({ trackId: 't1', savedAt: 1000, bundle: bundle('t1', 50) });
    });

    it('keeps a single slot: a second write replaces the first', () => {
        const s = new MemStorage();
        writeDraft(s, bundle('a', 1), 1);
        writeDraft(s, bundle('b', 2), 2);
        expect(readDraft(s)?.trackId).toBe('b');
        expect(s.data.size).toBe(1);
    });

    it('reads unreadable content as null and never throws', () => {
        const s = new MemStorage();
        expect(readDraft(s)).toBeNull();
        s.data.set(DRAFT_KEY, '{not json');
        expect(readDraft(s)).toBeNull();
        s.data.set(DRAFT_KEY, '{"trackId":3}');
        expect(readDraft(s)).toBeNull();
        s.data.set(DRAFT_KEY, 'null');
        expect(readDraft(s)).toBeNull();
        const throwing: DraftStorage = {
            getItem: () => { throw new Error('denied'); },
            setItem: () => undefined,
            removeItem: () => { throw new Error('denied'); },
        };
        expect(readDraft(throwing)).toBeNull();
        expect(() => clearDraft(throwing)).not.toThrow();
    });

    it('reports a failed write instead of throwing', () => {
        const s = new MemStorage();
        s.failWrites = true;
        expect(writeDraft(s, bundle('t', 1), 1)).toBe(false);
    });

    it('clears the slot', () => {
        const s = new MemStorage();
        writeDraft(s, bundle('t', 1), 1);
        clearDraft(s);
        expect(readDraft(s)).toBeNull();
    });
});

describe('draftToOffer', () => {
    const draft = { trackId: 't', savedAt: 9, bundle: bundle('t', 200) };
    it('offers the draft when it is newer than the stored track', () => {
        expect(draftToOffer(draft, bundle('t', 100))).toBe(draft);
    });
    it('offers the draft when the track was never stored', () => {
        expect(draftToOffer(draft, null)).toBe(draft);
    });
    it('offers nothing when the stored track is as new or newer', () => {
        expect(draftToOffer(draft, bundle('t', 200))).toBeNull();
        expect(draftToOffer(draft, bundle('t', 300))).toBeNull();
    });
    it('offers nothing without a draft', () => {
        expect(draftToOffer(null, null)).toBeNull();
    });
});

describe('draftForOpening', () => {
    const draft = { trackId: 'a', savedAt: 9, bundle: bundle('a', 200) };
    it('offers the draft of the track being opened when it is newer', () => {
        expect(draftForOpening({ draft, openedId: 'a', openedStored: true, storedOfDraft: bundle('a', 100) })).toBe(draft);
        expect(draftForOpening({ draft, openedId: 'a', openedStored: true, storedOfDraft: bundle('a', 200) })).toBeNull();
    });
    it('does not offer a stored track B the draft of a stored track A', () => {
        expect(draftForOpening({ draft, openedId: 'b', openedStored: true, storedOfDraft: bundle('a', 100) })).toBeNull();
    });
    it('offers the draft of a never-stored track when opening without a stored track', () => {
        expect(draftForOpening({ draft, openedId: 'new', openedStored: false, storedOfDraft: null })).toBe(draft);
    });
    it('does not offer the draft of a never-stored track on a stored track', () => {
        expect(draftForOpening({ draft, openedId: 'b', openedStored: true, storedOfDraft: null })).toBeNull();
    });
    it('does not offer the draft of a stored track A on a new unstored track', () => {
        expect(draftForOpening({ draft, openedId: 'new', openedStored: false, storedOfDraft: bundle('a', 100) })).toBeNull();
    });
    it('offers nothing without a draft', () => {
        expect(draftForOpening({ draft: null, openedId: 'a', openedStored: true, storedOfDraft: null })).toBeNull();
    });
});

describe('DraftAutosave', () => {
    function setup(over: { dirty?: boolean; worth?: boolean; paused?: boolean } = {}) {
        const store = new MemStorage();
        let updatedAt = 10;
        let dirty = over.dirty ?? true;
        let paused = over.paused ?? false;
        let tickFn: (() => void) | null = null;
        const cleared: unknown[] = [];
        const onFailure = jest.fn();
        const auto = new DraftAutosave({
            store,
            getUpdatedAt: () => updatedAt,
            getBundle: () => bundle('t', updatedAt),
            isDirty: () => dirty,
            worthKeeping: () => over.worth ?? true,
            isPaused: () => paused,
            onFailure,
            now: () => 5000,
            scheduler: {
                setInterval: (fn, ms) => { tickFn = fn; cleared.push(ms); return 1; },
                clearInterval: () => { tickFn = null; },
            },
        });
        return {
            store, auto, onFailure, cleared,
            tick: () => tickFn?.(),
            running: () => tickFn !== null,
            change: () => { updatedAt += 1; },
            setDirty: (d: boolean) => { dirty = d; },
            setPaused: (p: boolean) => { paused = p; },
        };
    }

    it('starts a timer every 5 seconds and stops it', () => {
        const t = setup();
        expect(DRAFT_INTERVAL_MS).toBe(5000);
        t.auto.start();
        expect(t.running()).toBe(true);
        expect(t.cleared).toEqual([5000]);
        t.auto.stop();
        expect(t.running()).toBe(false);
    });

    it('writes a draft when dirty and changed, then waits for the next change', () => {
        const t = setup();
        t.auto.start();
        t.tick();
        expect(readDraft(t.store)?.bundle.updatedAt).toBe(10);
        t.store.data.delete(DRAFT_KEY);
        t.tick(); // unchanged: no second write
        expect(readDraft(t.store)).toBeNull();
        t.change();
        t.tick();
        expect(readDraft(t.store)?.bundle.updatedAt).toBe(11);
    });

    it('writes nothing while the track is clean, paused or not worth keeping', () => {
        const clean = setup({ dirty: false });
        clean.auto.start(); clean.tick();
        expect(readDraft(clean.store)).toBeNull();

        const paused = setup({ paused: true });
        paused.auto.start(); paused.tick();
        expect(readDraft(paused.store)).toBeNull();
        paused.setPaused(false); paused.tick();
        expect(readDraft(paused.store)).not.toBeNull();

        const empty = setup({ worth: false });
        empty.auto.start(); empty.tick();
        expect(readDraft(empty.store)).toBeNull();
    });

    it('a failed write never throws, retries on the next tick and reports once per session', () => {
        const t = setup();
        t.store.failWrites = true;
        t.auto.start();
        expect(() => t.tick()).not.toThrow();
        t.tick();
        t.tick();
        expect(t.onFailure).toHaveBeenCalledTimes(1);
        t.store.failWrites = false;
        t.tick();
        expect(readDraft(t.store)).not.toBeNull();
        t.auto.resetSession();
        t.store.failWrites = true;
        t.change();
        t.tick();
        expect(t.onFailure).toHaveBeenCalledTimes(2);
    });

    it('flush writes at once when dirty and changed, but only while running', () => {
        const t = setup();
        t.auto.flush();
        expect(readDraft(t.store)).toBeNull();
        t.auto.start();
        t.auto.flush();
        expect(readDraft(t.store)).not.toBeNull();
    });

    it('clear removes the draft and lets the same state be written again later', () => {
        const t = setup();
        t.auto.start();
        t.tick();
        t.auto.clear();
        expect(readDraft(t.store)).toBeNull();
        t.tick();
        expect(readDraft(t.store)).not.toBeNull();
    });
});

describe('leave warning decision', () => {
    it('warns only when exit would ask', () => {
        expect(shouldWarnBeforeUnload({ dirty: true, empty: false, stored: true })).toBe(true);
        expect(shouldWarnBeforeUnload({ dirty: true, empty: false, stored: false })).toBe(true);
        expect(shouldWarnBeforeUnload({ dirty: false, empty: false, stored: true })).toBe(false);
        expect(shouldWarnBeforeUnload({ dirty: true, empty: true, stored: false })).toBe(false);
        expect(shouldWarnBeforeUnload({ dirty: true, empty: true, stored: true })).toBe(true);
    });
});

describe('wiring (source)', () => {
    const manager = readFileSync(join(__dirname, '../../mode/EditorManager.ts'), 'utf8');
    const persistence = readFileSync(join(__dirname, '../../mode/EditorPersistence.ts'), 'utf8');
    const coordinator = readFileSync(join(__dirname, '../../mode/ModeCoordinator.ts'), 'utf8');
    it('the beforeunload listener is added on show and removed on hide', () => {
        expect(manager).toContain("addEventListener('beforeunload'");
        expect(manager).toContain("removeEventListener('beforeunload'");
    });
    it('a successful save and the way out clear the draft', () => {
        expect(persistence).toContain('clearDraft');
        expect(coordinator).toContain('clearDraft');
    });
});
