import { describe, expect, it, beforeEach, beforeAll } from '@jest/globals';
import { DEFAULT_LIGHT } from '../EditorState';
import { getGlobalLight, setGlobalLight, resolveLight } from '../lightStore';

// jest's default `node` environment has no `localStorage`. Stub a
// minimal in-memory shim so the store's read/write paths exercise.
beforeAll(() => {
    if (typeof (globalThis as Record<string, unknown>).localStorage === 'undefined') {
        const store = new Map<string, string>();
        (globalThis as Record<string, unknown>).localStorage = {
            getItem: (k: string) => store.has(k) ? store.get(k) : null,
            setItem: (k: string, v: string) => { store.set(k, v); },
            removeItem: (k: string) => { store.delete(k); },
            clear: () => { store.clear(); },
            key: (_i: number) => null,
            length: 0,
        };
    }
});

describe('lightStore', () => {
    beforeEach(() => {
        localStorage.clear();
    });

    it('getGlobalLight returns DEFAULT_LIGHT when storage is empty', () => {
        expect(getGlobalLight()).toEqual(DEFAULT_LIGHT);
    });

    it('round-trips through setGlobalLight / getGlobalLight', () => {
        setGlobalLight({ angle: 200, elevation: 0.8 });
        expect(getGlobalLight()).toEqual({ angle: 200, elevation: 0.8 });
    });

    it('clamps elevation into [0.1, 1] on write', () => {
        setGlobalLight({ angle: 90, elevation: 2.0 });
        expect(getGlobalLight().elevation).toBe(1);
        setGlobalLight({ angle: 90, elevation: -5 });
        expect(getGlobalLight().elevation).toBe(0.1);
    });

    it('wraps angle into [0, 360) on write', () => {
        setGlobalLight({ angle: 450, elevation: 0.5 });
        expect(getGlobalLight().angle).toBe(90);
        setGlobalLight({ angle: -90, elevation: 0.5 });
        expect(getGlobalLight().angle).toBe(270);
    });

    it('resolveLight prefers per-track value over global default', () => {
        setGlobalLight({ angle: 0, elevation: 1 });
        expect(resolveLight({ angle: 180, elevation: 0.3 })).toEqual({ angle: 180, elevation: 0.3 });
    });

    it('resolveLight falls back to global default when track value is undefined', () => {
        setGlobalLight({ angle: 270, elevation: 0.5 });
        expect(resolveLight(undefined)).toEqual({ angle: 270, elevation: 0.5 });
    });

    it('returns default on corrupt JSON in storage', () => {
        try { localStorage.setItem('swaytrace.light', '{not valid'); } catch { /* skip if no storage */ }
        expect(getGlobalLight()).toEqual(DEFAULT_LIGHT);
    });
});
