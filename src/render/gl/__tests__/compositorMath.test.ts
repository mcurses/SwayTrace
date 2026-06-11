/**
 * S44.1 — GL compositor transform math must reproduce
 * CompositeRenderer's Canvas2D semantics exactly:
 *
 *   ctx.setTransform(k, 0, 0, k, cx - px*k, cy - py*k)
 *   → screen = (world - pivot) * k + canvasCenter,  k = worldScale * factor
 */

import { describe, expect, it } from '@jest/globals';
import { screenRectToClipQuad, worldPointToScreen, worldRectToScreenRect } from '../compositorMath';

const CAM = {
    worldScale: 0.67,
    pivotX: 1000,
    pivotY: 800,
    canvasCenterX: 400,
    canvasCenterY: 300,
};

describe('worldPointToScreen', () => {
    it('factor=1 collapses to the legacy camera-translate formula', () => {
        const k = CAM.worldScale * 1;
        const p = worldPointToScreen(1200, 900, { ...CAM, factor: 1 });
        expect(p.x).toBeCloseTo((1200 - CAM.pivotX) * k + CAM.canvasCenterX, 10);
        expect(p.y).toBeCloseTo((900 - CAM.pivotY) * k + CAM.canvasCenterY, 10);
    });

    it('the pivot always lands at the canvas center, any factor', () => {
        for (const factor of [0.25, 1, 2.5, 10]) {
            const p = worldPointToScreen(CAM.pivotX, CAM.pivotY, { ...CAM, factor });
            expect(p.x).toBeCloseTo(CAM.canvasCenterX, 10);
            expect(p.y).toBeCloseTo(CAM.canvasCenterY, 10);
        }
    });

    it('factor scales displacement from the pivot (parallax)', () => {
        const near = worldPointToScreen(1100, 800, { ...CAM, factor: 2 });
        const flat = worldPointToScreen(1100, 800, { ...CAM, factor: 1 });
        const dNear = near.x - CAM.canvasCenterX;
        const dFlat = flat.x - CAM.canvasCenterX;
        expect(dNear).toBeCloseTo(dFlat * 2, 10);
    });
});

describe('worldRectToScreenRect', () => {
    it('maps a world rect to the exact screen rect Canvas2D drawImage would cover', () => {
        const factor = 1.5;
        const k = CAM.worldScale * factor;
        const r = worldRectToScreenRect({ x: 500, y: 600, w: 200, h: 100 }, { ...CAM, factor });
        expect(r.x).toBeCloseTo((500 - CAM.pivotX) * k + CAM.canvasCenterX, 10);
        expect(r.y).toBeCloseTo((600 - CAM.pivotY) * k + CAM.canvasCenterY, 10);
        expect(r.w).toBeCloseTo(200 * k, 10);
        expect(r.h).toBeCloseTo(100 * k, 10);
    });
});

describe('screenRectToClipQuad', () => {
    it('converts screen rect corners to clip space with Y flipped', () => {
        // Full-canvas rect → the full clip-space quad.
        const verts = screenRectToClipQuad({ x: 0, y: 0, w: 800, h: 600 }, 800, 600);
        // 6 vertices × 4 floats (x, y, u, v).
        expect(verts.length).toBe(24);
        // First vertex: top-left (0,0) → clip (-1, +1), uv (0, 0).
        expect(verts[0]).toBeCloseTo(-1, 10);
        expect(verts[1]).toBeCloseTo(1, 10);
        expect(verts[2]).toBeCloseTo(0, 10);
        expect(verts[3]).toBeCloseTo(0, 10);
        // Some vertex must hit bottom-right (800,600) → clip (+1, -1), uv (1, 1).
        let foundBR = false;
        for (let i = 0; i < 24; i += 4) {
            if (Math.abs(verts[i] - 1) < 1e-9 && Math.abs(verts[i + 1] + 1) < 1e-9) {
                expect(verts[i + 2]).toBeCloseTo(1, 10);
                expect(verts[i + 3]).toBeCloseTo(1, 10);
                foundBR = true;
            }
        }
        expect(foundBR).toBe(true);
    });

    it('a half-canvas rect maps proportionally', () => {
        const verts = screenRectToClipQuad({ x: 200, y: 150, w: 400, h: 300 }, 800, 600);
        // Top-left (200,150) → ndc (-0.5, +0.5).
        expect(verts[0]).toBeCloseTo(-0.5, 10);
        expect(verts[1]).toBeCloseTo(0.5, 10);
    });
});
