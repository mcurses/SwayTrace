import { describe, it, expect, beforeEach, afterEach, jest } from '@jest/globals';
import { Serializer } from '../Serializer';
import type { TrackBundle } from '../EditorState';

/** Minimal in-memory localStorage with an optional byte budget. */
class FakeStorage {
    data = new Map<string, string>();
    quota = Infinity;
    getItem(k: string): string | null { return this.data.has(k) ? this.data.get(k)! : null; }
    setItem(k: string, v: string): void {
        let total = v.length;
        for (const [key, val] of this.data) if (key !== k) total += val.length;
        if (total > this.quota) throw new Error('QuotaExceededError');
        this.data.set(k, v);
    }
    removeItem(k: string): void { this.data.delete(k); }
    keys(): string[] { return [...this.data.keys()]; }
}

function bundle(id: string, name = id): TrackBundle {
    return { ...Serializer.createEmptyBundle(), id, name };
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
        storage.quota = storage.getItem('customTracks')!.length + 10;

        expect(Serializer.saveToLocalStorage(bundle('b'))).toBe(false);
        expect(Serializer.loadAllFromLocalStorage().map(b => b.id)).toEqual(['a']);
    });

    it('backs up an unreadable store instead of overwriting it', () => {
        const broken = '[{"id":"precious","name":"Precious"';
        storage.data.set('customTracks', broken);

        expect(Serializer.saveToLocalStorage(bundle('new'))).toBe(true);

        const backupKeys = storage.keys().filter(k => k.startsWith('customTracks.corrupt-backup.'));
        expect(backupKeys).toHaveLength(1);
        expect(storage.getItem(backupKeys[0])).toBe(broken);
        expect(Serializer.loadAllFromLocalStorage().map(b => b.id)).toEqual(['new']);
    });

    it('refuses to overwrite an unreadable store when the backup cannot be written', () => {
        const broken = '{not json';
        storage.data.set('customTracks', broken);
        storage.quota = broken.length; // no room for a backup copy

        expect(Serializer.saveToLocalStorage(bundle('new'))).toBe(false);
        expect(storage.getItem('customTracks')).toBe(broken);
    });

    it('never replaces an unreadable store on delete', () => {
        const broken = '{not json';
        storage.data.set('customTracks', broken);

        Serializer.deleteFromLocalStorage('anything');

        expect(storage.getItem('customTracks')).toBe(broken);
    });
});
