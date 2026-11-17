import { describe, it, expect, beforeEach, afterEach, jest } from '@jest/globals';
import { Serializer } from '../Serializer';
import type { TrackBundle } from '../EditorState';

/**
 * Minimal in-memory localStorage with an optional byte budget, key
 * enumeration (`length` / `key(i)`, used to find per-track entries) and an
 * optional per-key write failure to simulate a write dying at an exact step.
 */
class FakeStorage {
    data = new Map<string, string>();
    quota = Infinity;
    failSet: ((key: string) => boolean) | null = null;
    get length(): number { return this.data.size; }
    key(i: number): string | null { return [...this.data.keys()][i] ?? null; }
    getItem(k: string): string | null { return this.data.has(k) ? this.data.get(k)! : null; }
    setItem(k: string, v: string): void {
        if (this.failSet && this.failSet(k)) throw new Error('QuotaExceededError');
        let total = v.length;
        for (const [key, val] of this.data) if (key !== k) total += val.length;
        if (total > this.quota) throw new Error('QuotaExceededError');
        this.data.set(k, v);
    }
    removeItem(k: string): void { this.data.delete(k); }
    keys(): string[] { return [...this.data.keys()]; }
    used(): number { let n = 0; for (const v of this.data.values()) n += v.length; return n; }
    snapshot(): Map<string, string> { return new Map(this.data); }
}

const LEGACY = 'customTracks';
const INDEX = 'customTracks.index';
const entryKey = (id: string): string => `customTracks.track.${id}`;

function bundle(id: string, name = id): TrackBundle {
    return { ...Serializer.createEmptyBundle(), id, name };
}

/** A bundle with real geometry so "identical content" means something. */
function richBundle(id: string, points = 4): TrackBundle {
    const b = bundle(id, `Track ${id}`);
    b.centerPath = Array.from({ length: points }, (_, i) => ({
        x: i * 100 + 0.5, y: i * 37.25, handleIn: { x: -10, y: 0 }, handleOut: { x: 10, y: 0 },
    })) as unknown as TrackBundle['centerPath'];
    b.widthProfile = Array.from({ length: points }, (_, i) => 1 + i / 10);
    b.finishLine = { t: 0.25 } as unknown as TrackBundle['finishLine'];
    b.createdAt = 1700000000000;
    b.updatedAt = 1700000001234;
    return b;
}

function indexIds(storage: FakeStorage): string[] {
    return (JSON.parse(storage.getItem(INDEX)!) as { ids: string[] }).ids;
}

describe('Serializer local storage safety', () => {
    let storage: FakeStorage;
    let errorSpy: ReturnType<typeof jest.spyOn>;

    beforeEach(() => {
        storage = new FakeStorage();
        (globalThis as unknown as { localStorage: FakeStorage }).localStorage = storage;
        errorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    });

    afterEach(() => {
        errorSpy.mockRestore();
        delete (globalThis as unknown as { localStorage?: FakeStorage }).localStorage;
    });

    it('reports success and stores the bundle', () => {
        expect(Serializer.saveToLocalStorage(bundle('a'))).toBe(true);
        expect(Serializer.loadAllFromLocalStorage().map(b => b.id)).toEqual(['a']);
    });

    it('reports failure when storage is full and leaves existing tracks intact', () => {
        expect(Serializer.saveToLocalStorage(bundle('a'))).toBe(true);
        storage.quota = storage.used() + 10;

        expect(Serializer.saveToLocalStorage(bundle('b'))).toBe(false);
        expect(Serializer.loadAllFromLocalStorage().map(b => b.id)).toEqual(['a']);
    });

    it('keeps an unreadable old track list untouched and still saves new tracks', () => {
        const broken = '[{"id":"precious","name":"Precious"';
        storage.data.set(LEGACY, broken);

        expect(Serializer.saveToLocalStorage(bundle('new'))).toBe(true);

        expect(storage.getItem(LEGACY)).toBe(broken);
        expect(Serializer.loadAllFromLocalStorage().map(b => b.id)).toEqual(['new']);
    });

    it('refuses to save when an unreadable old track list leaves no room, and keeps it', () => {
        const broken = '{not json';
        storage.data.set(LEGACY, broken);
        storage.quota = broken.length; // no room for anything else

        expect(Serializer.saveToLocalStorage(bundle('new'))).toBe(false);
        expect(storage.getItem(LEGACY)).toBe(broken);
    });

    it('never replaces an unreadable store on delete', () => {
        const broken = '{not json';
        storage.data.set(LEGACY, broken);

        Serializer.deleteFromLocalStorage('anything');

        expect(storage.getItem(LEGACY)).toBe(broken);
    });

    describe('one entry per track plus an index', () => {
        it('stores each track under its own key and lists it in the index, without the old single key', () => {
            const a = richBundle('a');
            const b = richBundle('b');
            expect(Serializer.saveToLocalStorage(a)).toBe(true);
            expect(Serializer.saveToLocalStorage(b)).toBe(true);

            expect(JSON.parse(storage.getItem(entryKey('a'))!)).toEqual(a);
            expect(JSON.parse(storage.getItem(entryKey('b'))!)).toEqual(b);
            expect(indexIds(storage)).toEqual(['a', 'b']);
            expect(storage.getItem(LEGACY)).toBeNull();
        });

        it('keeps the old ordering rule: a re-saved track moves to the end', () => {
            Serializer.saveToLocalStorage(bundle('a'));
            Serializer.saveToLocalStorage(bundle('b'));
            Serializer.saveToLocalStorage(bundle('a', 'renamed'));

            expect(indexIds(storage)).toEqual(['b', 'a']);
            expect(Serializer.loadAllFromLocalStorage().map(b => `${b.id}:${b.name}`)).toEqual(['b:b', 'a:renamed']);
            expect(Serializer.loadFromLocalStorage('a')!.name).toBe('renamed');
        });

        it('delete removes the entry and its index line and nothing else', () => {
            Serializer.saveToLocalStorage(bundle('a'));
            Serializer.saveToLocalStorage(bundle('b'));
            const bRaw = storage.getItem(entryKey('b'));

            Serializer.deleteFromLocalStorage('a');

            expect(storage.getItem(entryKey('a'))).toBeNull();
            expect(indexIds(storage)).toEqual(['b']);
            expect(storage.getItem(entryKey('b'))).toBe(bRaw);
            expect(Serializer.loadFromLocalStorage('a')).toBeNull();
        });

        it('delete removes nothing when its index write fails', () => {
            Serializer.saveToLocalStorage(bundle('a'));
            Serializer.saveToLocalStorage(bundle('b'));
            storage.failSet = (k) => k === INDEX;
            const before = storage.snapshot();

            Serializer.deleteFromLocalStorage('a');

            expect(storage.snapshot()).toEqual(before);
        });
    });

    describe('migration from the old single-key array', () => {
        it('moves every old track to its own entry with identical content and keeps the old entry as a backup', () => {
            const old = [richBundle('t1', 3), richBundle('t2', 7), richBundle('t3', 12)];
            const legacyRaw = JSON.stringify(old);
            storage.data.set(LEGACY, legacyRaw);

            const loaded = Serializer.loadAllFromLocalStorage();

            expect(loaded).toEqual(old);
            for (const b of old) {
                expect(JSON.parse(storage.getItem(entryKey(b.id))!)).toEqual(b);
            }
            expect(indexIds(storage)).toEqual(['t1', 't2', 't3']);
            // The backup is the untouched original string, byte for byte.
            expect(storage.getItem(LEGACY)).toBe(legacyRaw);
        });

        it('later saves and deletes never touch the old entry', () => {
            const legacyRaw = JSON.stringify([richBundle('t1'), richBundle('t2')]);
            storage.data.set(LEGACY, legacyRaw);

            expect(Serializer.saveToLocalStorage(bundle('t1', 'edited'))).toBe(true);
            Serializer.deleteFromLocalStorage('t2');
            expect(Serializer.saveToLocalStorage(bundle('t3'))).toBe(true);

            expect(storage.getItem(LEGACY)).toBe(legacyRaw);
            expect(Serializer.loadAllFromLocalStorage().map(b => `${b.id}:${b.name}`)).toEqual(['t1:edited', 't3:t3']);
        });

        it('runs once: a track deleted after migration does not come back from the backup', () => {
            storage.data.set(LEGACY, JSON.stringify([bundle('t1'), bundle('t2')]));
            Serializer.loadAllFromLocalStorage();
            Serializer.deleteFromLocalStorage('t1');

            expect(Serializer.loadAllFromLocalStorage().map(b => b.id)).toEqual(['t2']);
        });

        it('never overwrites an entry that already exists under the new layout', () => {
            const newer = bundle('t1', 'newer');
            storage.data.set(entryKey('t1'), JSON.stringify(newer));
            storage.data.set(LEGACY, JSON.stringify([bundle('t1', 'older'), bundle('t2')]));

            const names = Serializer.loadAllFromLocalStorage().map(b => `${b.id}:${b.name}`);

            expect(names).toContain('t1:newer');
            expect(names).toContain('t2:t2');
            expect(JSON.parse(storage.getItem(entryKey('t1'))!)).toEqual(newer);
        });
    });

    describe('migration that fails halfway', () => {
        function seedLegacy(): { old: TrackBundle[]; raw: string } {
            const old = [richBundle('t1', 20), richBundle('t2', 20), richBundle('t3', 20)];
            const raw = JSON.stringify(old);
            storage.data.set(LEGACY, raw);
            return { old, raw };
        }

        it('rolls back the partial entries when storage runs out and keeps serving every track from the old entry', () => {
            const { old, raw } = seedLegacy();
            // Room for the old entry plus about one and a half copied tracks.
            storage.quota = raw.length + Math.floor(raw.length / 2);
            const before = storage.snapshot();

            const loaded = Serializer.loadAllFromLocalStorage();

            expect(loaded).toEqual(old);
            expect(Serializer.loadFromLocalStorage('t2')).toEqual(old[1]);
            expect(storage.snapshot()).toEqual(before); // no partial entries, no index, backup untouched
        });

        it('rolls back every copied entry when the index write is the step that fails', () => {
            const { old } = seedLegacy();
            storage.failSet = (k) => k === INDEX;
            const before = storage.snapshot();

            expect(Serializer.loadAllFromLocalStorage()).toEqual(old);
            expect(storage.snapshot()).toEqual(before);
        });

        it('refuses a save while unmigrated and short of space, reports it, and changes nothing', () => {
            const { old, raw } = seedLegacy();
            storage.quota = raw.length + Math.floor(raw.length / 2);
            const before = storage.snapshot();

            expect(Serializer.saveToLocalStorage(bundle('new'))).toBe(false);
            expect(storage.snapshot()).toEqual(before);
            expect(Serializer.loadAllFromLocalStorage()).toEqual(old);
        });

        it('lets the creator delete a track to free space, after which migration completes', () => {
            const { old, raw } = seedLegacy();
            storage.quota = raw.length + Math.floor(raw.length / 2);

            Serializer.deleteFromLocalStorage('t3');
            // Room now exists for the smaller old entry plus its copies.
            const remaining = Serializer.loadAllFromLocalStorage();

            expect(remaining).toEqual([old[0], old[1]]);
            expect(storage.getItem(INDEX)).not.toBeNull();
            expect(indexIds(storage)).toEqual(['t1', 't2']);
            expect(JSON.parse(storage.getItem(LEGACY)!)).toEqual([old[0], old[1]]);
        });

        it('retries on a later call once space is available', () => {
            const { old, raw } = seedLegacy();
            storage.quota = raw.length + 10;
            Serializer.loadAllFromLocalStorage();
            expect(storage.getItem(INDEX)).toBeNull();

            storage.quota = Infinity;
            expect(Serializer.saveToLocalStorage(bundle('new'))).toBe(true);

            expect(Serializer.loadAllFromLocalStorage().map(b => b.id)).toEqual(['t1', 't2', 't3', 'new']);
            for (const b of old) expect(JSON.parse(storage.getItem(entryKey(b.id))!)).toEqual(b);
            expect(storage.getItem(LEGACY)).toBe(raw);
        });
    });

    describe('a failed write of one track', () => {
        it('leaves every other track and the index untouched and reports false', () => {
            Serializer.saveToLocalStorage(richBundle('a'));
            Serializer.saveToLocalStorage(richBundle('b'));
            storage.quota = storage.used() + 50;
            const before = storage.snapshot();

            expect(Serializer.saveToLocalStorage(richBundle('c', 40))).toBe(false);

            expect(storage.snapshot()).toEqual(before);
            expect(Serializer.loadAllFromLocalStorage().map(b => b.id)).toEqual(['a', 'b']);
        });

        it('keeps the previous version of the same track when its own re-save fails', () => {
            const a = richBundle('a');
            Serializer.saveToLocalStorage(a);
            Serializer.saveToLocalStorage(richBundle('b'));
            storage.failSet = (k) => k === entryKey('a');

            expect(Serializer.saveToLocalStorage({ ...a, name: 'edited' })).toBe(false);
            expect(Serializer.loadFromLocalStorage('a')).toEqual(a);
            expect(Serializer.loadFromLocalStorage('b')).not.toBeNull();
        });

        it('still reports success when only the index write fails, because the entry is stored and found', () => {
            Serializer.saveToLocalStorage(bundle('a'));
            storage.failSet = (k) => k === INDEX;

            expect(Serializer.saveToLocalStorage(bundle('b'))).toBe(true);

            storage.failSet = null;
            expect(Serializer.loadAllFromLocalStorage().map(b => b.id)).toEqual(['a', 'b']);
        });
    });

    describe('an unreadable track entry', () => {
        function seed(): string {
            Serializer.saveToLocalStorage(bundle('a'));
            Serializer.saveToLocalStorage(bundle('b'));
            Serializer.saveToLocalStorage(bundle('c'));
            const broken = '{"id":"b","name":"half';
            storage.data.set(entryKey('b'), broken);
            return broken;
        }

        it('does not hide the other tracks and keeps its raw value', () => {
            const broken = seed();

            expect(Serializer.loadAllFromLocalStorage().map(b => b.id)).toEqual(['a', 'c']);
            expect(Serializer.loadFromLocalStorage('b')).toBeNull();
            expect(Serializer.loadFromLocalStorage('c')!.id).toBe('c');
            expect(storage.getItem(entryKey('b'))).toBe(broken);
        });

        it('survives saves and deletes of other tracks', () => {
            const broken = seed();

            Serializer.saveToLocalStorage(bundle('d'));
            Serializer.deleteFromLocalStorage('a');

            expect(storage.getItem(entryKey('b'))).toBe(broken);
            expect(indexIds(storage)).toContain('b');
        });

        it('treats valid JSON that is not a track as unreadable too', () => {
            seed();
            storage.data.set(entryKey('b'), '[1,2,3]');

            expect(Serializer.loadAllFromLocalStorage().map(b => b.id)).toEqual(['a', 'c']);
        });

        it('is backed up before a save under the same id replaces it', () => {
            const broken = seed();

            expect(Serializer.saveToLocalStorage(bundle('b', 'fresh'))).toBe(true);

            const backups = storage.keys().filter(k => k.startsWith('customTracks.corrupt-backup.'));
            expect(backups).toHaveLength(1);
            expect(storage.getItem(backups[0])).toBe(broken);
            expect(Serializer.loadFromLocalStorage('b')!.name).toBe('fresh');
        });

        it('is not replaced when its backup cannot be written', () => {
            const broken = seed();
            storage.failSet = (k) => k.startsWith('customTracks.corrupt-backup.');

            expect(Serializer.saveToLocalStorage(bundle('b', 'fresh'))).toBe(false);
            expect(storage.getItem(entryKey('b'))).toBe(broken);
        });
    });

    describe('index and entries drifting apart', () => {
        it('lists an entry that has no index line and adds the line on the next write', () => {
            Serializer.saveToLocalStorage(bundle('a'));
            storage.data.set(entryKey('orphan'), JSON.stringify(bundle('orphan')));

            expect(Serializer.loadAllFromLocalStorage().map(b => b.id)).toEqual(['a', 'orphan']);

            Serializer.saveToLocalStorage(bundle('b'));
            expect(indexIds(storage)).toEqual(['a', 'orphan', 'b']);
        });

        it('skips an index line without an entry, keeps the line, and lists everything else', () => {
            Serializer.saveToLocalStorage(bundle('a'));
            Serializer.saveToLocalStorage(bundle('b'));
            storage.data.delete(entryKey('a'));

            expect(Serializer.loadAllFromLocalStorage().map(b => b.id)).toEqual(['b']);
            expect(Serializer.saveToLocalStorage(bundle('c'))).toBe(true);
            expect(indexIds(storage)).toEqual(['a', 'b', 'c']);
        });

        it('serves a track whose entry is missing from the old backup when the backup still has it', () => {
            const t1 = richBundle('t1');
            storage.data.set(LEGACY, JSON.stringify([t1, richBundle('t2')]));
            Serializer.loadAllFromLocalStorage();
            storage.data.delete(entryKey('t1'));

            expect(Serializer.loadFromLocalStorage('t1')).toEqual(t1);
            expect(Serializer.loadAllFromLocalStorage().map(b => b.id)).toEqual(['t1', 't2']);
        });

        it('rebuilds an unreadable index from the entries without re-running the migration', () => {
            storage.data.set(LEGACY, JSON.stringify([bundle('t1'), bundle('t2')]));
            Serializer.loadAllFromLocalStorage();
            Serializer.deleteFromLocalStorage('t1');
            Serializer.saveToLocalStorage(bundle('t3'));
            storage.data.set(INDEX, '{garbage');

            expect(Serializer.loadAllFromLocalStorage().map(b => b.id).sort()).toEqual(['t2', 't3']);
            expect(Serializer.saveToLocalStorage(bundle('t4'))).toBe(true);
            expect([...indexIds(storage)].sort()).toEqual(['t2', 't3', 't4']);
        });
    });
});
