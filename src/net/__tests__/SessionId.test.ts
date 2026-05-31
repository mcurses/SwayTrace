import { beforeEach, describe, expect, it } from '@jest/globals';
import { __resetSessionIdCacheForTests, getSessionId } from '../SessionId';

class FakeStorage implements Storage {
    private map = new Map<string, string>();
    get length(): number { return this.map.size; }
    clear(): void { this.map.clear(); }
    getItem(key: string): string | null { return this.map.has(key) ? this.map.get(key)! : null; }
    key(index: number): string | null { return Array.from(this.map.keys())[index] ?? null; }
    removeItem(key: string): void { this.map.delete(key); }
    setItem(key: string, value: string): void { this.map.set(key, value); }
}

describe('getSessionId', () => {
    beforeEach(() => {
        __resetSessionIdCacheForTests();
        const storage = new FakeStorage();
        (globalThis as any).window = { sessionStorage: storage };
    });

    it('returns the same id on repeated calls in one tab', () => {
        const a = getSessionId();
        const b = getSessionId();
        expect(a).toBe(b);
        expect(a).toMatch(/^[a-z0-9]{16}$/);
    });

    it('produces a new id when sessionStorage is empty (different tab)', () => {
        const a = getSessionId();
        // Simulate a fresh tab: new sessionStorage + cache reset.
        __resetSessionIdCacheForTests();
        (globalThis as any).window = { sessionStorage: new FakeStorage() };
        const b = getSessionId();
        expect(a).not.toBe(b);
    });

    it('persists the id across cache reset within the same tab', () => {
        const a = getSessionId();
        // Cache cleared (e.g. module re-import) but sessionStorage intact.
        __resetSessionIdCacheForTests();
        const b = getSessionId();
        expect(a).toBe(b);
    });

    it('falls back to in-memory id when sessionStorage is missing', () => {
        (globalThis as any).window = {};
        __resetSessionIdCacheForTests();
        const id = getSessionId();
        expect(id).toMatch(/^[a-z0-9]{16}$/);
    });
});
