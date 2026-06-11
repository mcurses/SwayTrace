/**
 * S43.3 — layer canvas allocation rect from content AABB.
 */

import { describe, expect, it } from '@jest/globals';
import { computeLayerCanvasRect } from '../layerCanvasRect';

const MAP = { width: 5000, height: 4000 };

describe('computeLayerCanvasRect', () => {
    it('null AABB falls back to the full map at origin', () => {
        expect(computeLayerCanvasRect(null, MAP)).toEqual({ x: 0, y: 0, w: 5000, h: 4000 });
    });

    it('clamps the AABB to map bounds and floors/ceils to integer pixels', () => {
        // AABB partially outside the map (P127 pads can push past edges).
        const rect = computeLayerCanvasRect([-100.7, 50.2, 1200.4, 4100.9], MAP);
        expect(rect).toEqual({ x: 0, y: 50, w: 1201, h: 3950 });
    });

    it('interior AABB allocates exactly the padded content size', () => {
        const rect = computeLayerCanvasRect([1000, 2000, 3000, 3500], MAP);
        expect(rect).toEqual({ x: 1000, y: 2000, w: 2000, h: 1500 });
    });

    it('degenerate or out-of-map AABB falls back to the full map', () => {
        expect(computeLayerCanvasRect([6000, 5000, 7000, 6000], MAP)).toEqual({ x: 0, y: 0, w: 5000, h: 4000 });
        expect(computeLayerCanvasRect([100, 100, 100, 100], MAP)).toEqual({ x: 0, y: 0, w: 5000, h: 4000 });
    });
});
