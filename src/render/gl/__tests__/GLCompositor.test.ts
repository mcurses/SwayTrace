/**
 * S44.1 — GLCompositor jsdom-safe degradation. Real GL behavior is
 * verified by the parity probe (S44.4); these tests pin the contract
 * for environments without WebGL2: graceful no-op, never throw.
 */

import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { GLCompositor } from '../GLCompositor';

beforeAll(() => {
    (globalThis as Record<string, unknown>).document = {
        createElement: (tag: string) => {
            if (tag !== 'canvas') throw new Error(`unexpected createElement(${tag})`);
            return {
                width: 0,
                height: 0,
                getContext: () => null, // no webgl2 in jsdom
                addEventListener: () => undefined,
            };
        },
    };
});

afterAll(() => {
    delete (globalThis as Record<string, unknown>).document;
});

describe('GLCompositor without WebGL2', () => {
    it('reports unsupported and begin() returns false', () => {
        const c = new GLCompositor();
        expect(c.isSupported()).toBe(false);
        expect(c.begin(800, 600)).toBe(false);
    });

    it('draw calls and end() never throw without GL', () => {
        const c = new GLCompositor();
        const fakeSource = { width: 10, height: 10 } as HTMLCanvasElement;
        expect(() => {
            c.drawTexture(fakeSource, { x: 0, y: 0, w: 10, h: 10 }, 1);
            c.drawSolid(255, 0, 0, 0.5, 'multiply');
            c.markDirty(fakeSource);
            c.clearTextureCache();
            c.end();
        }).not.toThrow();
    });

    it('has not failed permanently merely because GL is absent', () => {
        // Absence of WebGL2 is "unsupported", not "failed" — a later
        // context (different environment) may still work.
        const c = new GLCompositor();
        expect(c.hasFailedPermanently()).toBe(false);
    });
});
