import { describe, expect, test } from '@jest/globals';
import { worldToUV, screenToNDC, RampTrailGL } from '../RampTrailGL';

describe('worldToUV', () => {
    test('maps top-left corner of srcRect to (0, 0)', () => {
        const uv = worldToUV(10, 20, { x: 10, y: 20, w: 100, h: 50 });
        expect(uv[0]).toBeCloseTo(0, 6);
        expect(uv[1]).toBeCloseTo(0, 6);
    });
    test('maps bottom-right corner to (1, 1)', () => {
        const uv = worldToUV(110, 70, { x: 10, y: 20, w: 100, h: 50 });
        expect(uv[0]).toBeCloseTo(1, 6);
        expect(uv[1]).toBeCloseTo(1, 6);
    });
    test('maps centre to (0.5, 0.5)', () => {
        const uv = worldToUV(60, 45, { x: 10, y: 20, w: 100, h: 50 });
        expect(uv[0]).toBeCloseTo(0.5, 6);
        expect(uv[1]).toBeCloseTo(0.5, 6);
    });
    test('zero-width srcRect returns 0 (degenerate, never NaN)', () => {
        const uv = worldToUV(50, 50, { x: 10, y: 20, w: 0, h: 50 });
        expect(uv[0]).toBe(0);
        expect(Number.isFinite(uv[0])).toBe(true);
    });
});

describe('screenToNDC', () => {
    test('top-left of canvas maps to NDC (-1, +1)', () => {
        const ndc = screenToNDC(0, 0, 800, 600);
        expect(ndc[0]).toBeCloseTo(-1, 6);
        expect(ndc[1]).toBeCloseTo(+1, 6);
    });
    test('bottom-right of canvas maps to NDC (+1, -1)', () => {
        const ndc = screenToNDC(800, 600, 800, 600);
        expect(ndc[0]).toBeCloseTo(+1, 6);
        expect(ndc[1]).toBeCloseTo(-1, 6);
    });
    test('centre of canvas maps to NDC (0, 0)', () => {
        const ndc = screenToNDC(400, 300, 800, 600);
        expect(ndc[0]).toBeCloseTo(0, 6);
        expect(ndc[1]).toBeCloseTo(0, 6);
    });
});

describe('RampTrailGL — constructor + no-context fallback', () => {
    test('constructs in jsdom (no WebGL2) without throwing; disabled state', () => {
        // jsdom canvases don't have WebGL2; the constructor must
        // tolerate this and self-disable rather than crash.
        const gl = new RampTrailGL({ width: 800, height: 600 });
        expect(gl.isEnabled()).toBe(false);
        // No-op methods should not throw when disabled.
        expect(() => gl.beginFrame()).not.toThrow();
        // getOutputCanvas returns the offscreen canvas (empty / 0x0 ok)
        expect(gl.getOutputCanvas()).toBeDefined();
    });

    test('dispose is idempotent', () => {
        const gl = new RampTrailGL({ width: 800, height: 600 });
        expect(() => gl.dispose()).not.toThrow();
        expect(() => gl.dispose()).not.toThrow();
    });

    test('disabled instance no-ops draws without throwing', () => {
        // E22.4 — context-loss + cull-cap paths exercise draw calls on a
        // disabled instance; they must be safe.
        const gl = new RampTrailGL({ width: 800, height: 600 });
        expect(gl.isEnabled()).toBe(false);
        expect(() => gl.setSourceFromCanvas({} as unknown as HTMLCanvasElement)).not.toThrow();
        expect(() =>
            gl.drawWarpQuad(
                [[0, 0], [800, 0], [800, 600], [0, 600]],
                [[0, 0], [1, 0], [1, 1], [0, 1]],
                1,
            ),
        ).not.toThrow();
    });
});
