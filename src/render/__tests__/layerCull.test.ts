/**
 * P127 — whole-layer viewport cull decision logic.
 */

import { describe, expect, it } from '@jest/globals';
import {
    aabbIntersects, layerHasVisibleContent, ringAABB, visibleWorldRect,
    type AABB, type LayerCullInput,
} from '../layerCull';

const VIEW: AABB = [0, 0, 1000, 1000];

function baseInput(overrides: Partial<LayerCullInput> = {}): LayerCullInput {
    return {
        layer: 1,
        view: VIEW,
        viewForRamp: () => VIEW,
        chunkAABB: null,
        blobs: [],
        ramps: [],
        lamps: [],
        nightOverlayActive: false,
        trailBounds: null,
        collectibles: [],
        lightElevation: null,
        heightPerLayer: 30,
        ...overrides,
    };
}

describe('visibleWorldRect', () => {
    it('centers on the pivot with half-extents canvas/(2k)', () => {
        expect(visibleWorldRect(100, 200, 800, 600, 2)).toEqual([-100, 50, 300, 350]);
    });

    it('grows as k shrinks (zoomed out sees more world)', () => {
        const near = visibleWorldRect(0, 0, 800, 600, 1);
        const far = visibleWorldRect(0, 0, 800, 600, 0.5);
        expect(far[0]).toBeLessThan(near[0]);
        expect(far[2]).toBeGreaterThan(near[2]);
    });
});

describe('aabbIntersects', () => {
    it('detects overlap, touch, and miss', () => {
        expect(aabbIntersects([0, 0, 10, 10], [5, 5, 20, 20])).toBe(true);
        expect(aabbIntersects([0, 0, 10, 10], [10, 10, 20, 20])).toBe(true); // edge touch
        expect(aabbIntersects([0, 0, 10, 10], [11, 0, 20, 10])).toBe(false);
    });
});

describe('layerHasVisibleContent', () => {
    it('empty layer (no content sources) is culled', () => {
        expect(layerHasVisibleContent(baseInput())).toBe(false);
    });

    it('chunk AABB inside view → visible; far away → culled', () => {
        expect(layerHasVisibleContent(baseInput({ chunkAABB: [500, 500, 600, 600] }))).toBe(true);
        expect(layerHasVisibleContent(baseInput({ chunkAABB: [5000, 5000, 6000, 6000] }))).toBe(false);
    });

    it('any blob intersecting the view keeps the layer', () => {
        const off = { aabb: [3000, 3000, 3100, 3100] as AABB };
        const on = { aabb: [900, 900, 1100, 1100] as AABB };
        expect(layerHasVisibleContent(baseInput({ blobs: [off] }))).toBe(false);
        expect(layerHasVisibleContent(baseInput({ blobs: [off, on] }))).toBe(true);
    });

    it('ramps test against the LOW layer rect (conservative for mixed parallax)', () => {
        // Ramp AABB misses the layer view but hits the (larger) low-layer rect.
        const bigLowView: AABB = [-2000, -2000, 3000, 3000];
        const input = baseInput({
            ramps: [{ loLayer: 0, aabb: [1500, 1500, 1600, 1600] }],
            viewForRamp: (lo) => (lo === 0 ? bigLowView : VIEW),
        });
        expect(layerHasVisibleContent(input)).toBe(true);
        // Same ramp with the small rect everywhere → culled.
        expect(layerHasVisibleContent(baseInput({
            ramps: [{ loLayer: 0, aabb: [1500, 1500, 1600, 1600] }],
        }))).toBe(false);
    });

    it('lamp sprite pass keeps the layer only when lamp.roadLayer + 1 === layer', () => {
        const lamp = { x: 1050, y: 500, bulbHeight: 12, roadLayer: 0, radius: 300 };
        // Lamp 50 px outside the view but within the sprite pad.
        expect(layerHasVisibleContent(baseInput({ layer: 1, lamps: [lamp] }))).toBe(true);
        // Same lamp, different layer → not relevant.
        expect(layerHasVisibleContent(baseInput({ layer: 2, lamps: [lamp] }))).toBe(false);
    });

    it('low sun elevation extends the lamp shadow reach', () => {
        const lamp = { x: 1400, y: 500, bulbHeight: 12, roadLayer: 0, radius: 0 };
        // 400 px out: beyond the sprite pad alone, reachable only via
        // the shadow term √2·(12 + 1·30)/0.1 ≈ 594.
        expect(layerHasVisibleContent(baseInput({
            layer: 1, lamps: [lamp], lightElevation: 0.1,
        }))).toBe(true);
        expect(layerHasVisibleContent(baseInput({
            layer: 1, lamps: [lamp], lightElevation: 1.0,
        }))).toBe(false);
    });

    it('night overlay makes ANY lamp relevant within its lit-cone radius', () => {
        const lamp = { x: 1200, y: 500, bulbHeight: 12, roadLayer: 5, radius: 300 };
        expect(layerHasVisibleContent(baseInput({
            layer: 1, lamps: [lamp], nightOverlayActive: true,
        }))).toBe(true);
        expect(layerHasVisibleContent(baseInput({
            layer: 1, lamps: [lamp], nightOverlayActive: false,
        }))).toBe(false);
    });

    it('trail content bounds keep the layer when intersecting', () => {
        expect(layerHasVisibleContent(baseInput({ trailBounds: [800, 800, 1200, 1200] }))).toBe(true);
        expect(layerHasVisibleContent(baseInput({ trailBounds: [2000, 2000, 2200, 2200] }))).toBe(false);
    });

    it('collectibles filter by layer and pad', () => {
        const orb = { x: 1040, y: 500, layer: 1 };
        expect(layerHasVisibleContent(baseInput({ layer: 1, collectibles: [orb] }))).toBe(true);
        expect(layerHasVisibleContent(baseInput({ layer: 2, collectibles: [orb] }))).toBe(false);
    });
});

describe('ringAABB', () => {
    it('bounds a polygon and returns null for empty input', () => {
        expect(ringAABB([[0, 5], [10, -5], [3, 8]])).toEqual([0, -5, 10, 8]);
        expect(ringAABB([])).toBeNull();
    });
});
