/**
 * E63.6 — a test drive reads the editor's unsaved track from memory; the
 * stored tracks are never written for it.
 */
import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';
import { Serializer } from '../Serializer';
import { Integrations } from '../Integrations';
import { TestDriveCopy } from '../testDriveCopy';
import type { TrackBundle } from '../EditorState';

class FakeStorage {
    data = new Map<string, string>();
    get length(): number { return this.data.size; }
    key(i: number): string | null { return [...this.data.keys()][i] ?? null; }
    getItem(k: string): string | null { return this.data.has(k) ? this.data.get(k)! : null; }
    setItem(k: string, v: string): void { this.data.set(k, v); }
    removeItem(k: string): void { this.data.delete(k); }
    snapshot(): Map<string, string> { return new Map(this.data); }
}

function road(id: string, name: string, x0 = 0): TrackBundle {
    const b = { ...Serializer.createEmptyBundle(), id, name };
    b.centerPath = [
        { id: 'a', x: x0 + 300, y: 300 }, { id: 'b', x: x0 + 900, y: 300 },
        { id: 'c', x: x0 + 900, y: 900 }, { id: 'd', x: x0 + 300, y: 900 },
    ] as TrackBundle['centerPath'];
    b.derived = { bounds: [[[0, 0], [10, 0], [10, 10]]], checkpoints: [], timestamp: b.updatedAt + 1 };
    return b;
}

let storage: FakeStorage;
const g = globalThis as unknown as { localStorage?: unknown };

beforeEach(() => {
    storage = new FakeStorage();
    g.localStorage = storage;
    TestDriveCopy.clear();
});

afterEach(() => {
    TestDriveCopy.clear();
    delete g.localStorage;
});

describe('TestDriveCopy', () => {
    it('holds one unsaved track by id until cleared', () => {
        const b = road('custom_t', 'Draft');
        expect(TestDriveCopy.get()).toBeNull();
        TestDriveCopy.set(b);
        expect(TestDriveCopy.forId('custom_t')).toBe(b);
        expect(TestDriveCopy.forId('custom_other')).toBeNull();
        TestDriveCopy.clear();
        expect(TestDriveCopy.forId('custom_t')).toBeNull();
    });
});

describe('play-side track lookup while test driving', () => {
    it('reads the unsaved copy before the stored one, without writing storage', () => {
        const stored = road('custom_a', 'Stored');
        expect(Serializer.saveToLocalStorage(stored)).toBe(true);
        const before = storage.snapshot();

        const edited = road('custom_a', 'Edited', 50);
        TestDriveCopy.set(edited);
        expect(Integrations.getPlayableTrackBundle('custom_a')?.name).toBe('Edited');
        expect(Integrations.getCustomTrackDisplayName('custom_a')).toBe('Edited');
        // The storage lookup (track manager, publishing) still sees what is stored.
        expect(Integrations.getCustomTrackBundle('custom_a')?.name).toBe('Stored');
        expect(storage.snapshot()).toEqual(before);

        TestDriveCopy.clear();
        expect(Integrations.getPlayableTrackBundle('custom_a')?.name).toBe('Stored');
    });

    it('adds a never-stored copy to the playable track list, and drops it when cleared', () => {
        const trackData = { tracks: [] as { name: string }[] };
        TestDriveCopy.set(road('custom_new', 'Fresh'));
        Integrations.mergeCustomTracksIntoTrackData(trackData);
        expect(trackData.tracks.map((t) => t.name)).toEqual(['custom_new']);
        expect(storage.data.size).toBe(0);

        TestDriveCopy.clear();
        const after = { tracks: [] as { name: string }[] };
        Integrations.mergeCustomTracksIntoTrackData(after);
        expect(after.tracks).toEqual([]);
    });

    it('the copy replaces the stored entry of the same track in the playable list', () => {
        Serializer.saveToLocalStorage(road('custom_a', 'Stored'));
        const edited = road('custom_a', 'Edited');
        edited.mapSize = { width: 1234, height: 1000 };
        TestDriveCopy.set(edited);
        const trackData = { tracks: [] as { name: string; mapSize?: { width: number } }[] };
        Integrations.mergeCustomTracksIntoTrackData(trackData);
        expect(trackData.tracks).toHaveLength(1);
        expect(trackData.tracks[0].mapSize?.width).toBeGreaterThan(1234);
    });
});
