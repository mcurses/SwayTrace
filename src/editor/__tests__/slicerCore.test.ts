/**
 * E45.1 — pure slicer cores: mask → polygons (with holes), representative
 * color extraction, and slice-plan math. No GL, no DOM.
 */
import { describe, expect, it } from '@jest/globals';
import {
    maskToSlicePolygons,
    ringsToLocal,
    SlicePolygon,
} from '../slicer/maskToSlicePolygons';
import { simplifyRing } from '../slicer/simplify';
import { extractSliceColor } from '../slicer/sliceColor';
import { computeSlicePlan } from '../slicer/slicePlan';

// ---- helpers ----------------------------------------------------------

/** Build a w×h 0/1 mask from a predicate over pixel centers. */
function mask(w: number, h: number, inside: (x: number, y: number) => boolean): Float64Array {
    const m = new Float64Array(w * h);
    for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
            m[y * w + x] = inside(x + 0.5, y + 0.5) ? 1 : 0;
        }
    }
    return m;
}

/** Shoelace area of a ring (unclosed point list). */
function ringArea(ring: number[][]): number {
    let a = 0;
    for (let i = 0; i < ring.length; i++) {
        const [x1, y1] = ring[i];
        const [x2, y2] = ring[(i + 1) % ring.length];
        a += x1 * y2 - x2 * y1;
    }
    return Math.abs(a / 2);
}

/** Build an RGBA buffer from per-pixel [r,g,b,a] tuples. */
function rgba(pixels: number[][]): Uint8ClampedArray {
    const buf = new Uint8ClampedArray(pixels.length * 4);
    pixels.forEach((p, i) => buf.set(p, i * 4));
    return buf;
}

// ---- maskToSlicePolygons ----------------------------------------------

describe('maskToSlicePolygons', () => {
    it('extracts a filled disk as one polygon without holes', () => {
        const w = 64, h = 64, r = 20;
        const m = mask(w, h, (x, y) => (x - 32) ** 2 + (y - 32) ** 2 <= r * r);
        const polys = maskToSlicePolygons(m, w, h, { simplifyTolerance: 1, minArea: 4 });
        expect(polys).toHaveLength(1);
        expect(polys[0].holes).toHaveLength(0);
        // Area within 10% of the true disk area.
        expect(ringArea(polys[0].outer)).toBeGreaterThan(Math.PI * r * r * 0.9);
        expect(ringArea(polys[0].outer)).toBeLessThan(Math.PI * r * r * 1.1);
    });

    it('keeps the hole of an annulus, and drops it with dropHoles', () => {
        const w = 64, h = 64;
        const ann = (x: number, y: number) => {
            const d2 = (x - 32) ** 2 + (y - 32) ** 2;
            return d2 <= 24 * 24 && d2 >= 10 * 10;
        };
        const m = mask(w, h, ann);
        const withHoles = maskToSlicePolygons(m, w, h, { simplifyTolerance: 1, minArea: 4 });
        expect(withHoles).toHaveLength(1);
        expect(withHoles[0].holes).toHaveLength(1);
        const noHoles = maskToSlicePolygons(m, w, h, { simplifyTolerance: 1, minArea: 4, dropHoles: true });
        expect(noHoles).toHaveLength(1);
        expect(noHoles[0].holes).toHaveLength(0);
    });

    it('extracts two disjoint blobs as two polygons', () => {
        const w = 96, h = 48;
        const m = mask(w, h, (x, y) =>
            (x - 24) ** 2 + (y - 24) ** 2 <= 100 || (x - 72) ** 2 + (y - 24) ** 2 <= 100);
        const polys = maskToSlicePolygons(m, w, h, { simplifyTolerance: 1, minArea: 4 });
        expect(polys).toHaveLength(2);
    });

    it('culls specks below minArea', () => {
        const w = 64, h = 64;
        // Big blob + a 2×2 speck.
        const m = mask(w, h, (x, y) =>
            (x - 20) ** 2 + (y - 32) ** 2 <= 144 || (x >= 54 && x < 56 && y >= 8 && y < 10));
        const polys = maskToSlicePolygons(m, w, h, { simplifyTolerance: 1, minArea: 16 });
        expect(polys).toHaveLength(1);
    });

    it('returns [] for an empty mask', () => {
        const m = new Float64Array(32 * 32);
        expect(maskToSlicePolygons(m, 32, 32, { simplifyTolerance: 1, minArea: 4 })).toHaveLength(0);
    });

    it('higher simplify tolerance yields fewer or equal vertices', () => {
        const w = 64, h = 64;
        const m = mask(w, h, (x, y) => (x - 32) ** 2 + (y - 32) ** 2 <= 400);
        const fine = maskToSlicePolygons(m, w, h, { simplifyTolerance: 0.1, minArea: 4 });
        const coarse = maskToSlicePolygons(m, w, h, { simplifyTolerance: 3, minArea: 4 });
        expect(coarse[0].outer.length).toBeLessThanOrEqual(fine[0].outer.length);
        expect(coarse[0].outer.length).toBeGreaterThanOrEqual(3);
    });
});

describe('simplifyRing', () => {
    it('removes collinear points but keeps square corners', () => {
        // A 10×10 square traced with redundant midpoints.
        const ring = [
            [0, 0], [5, 0], [10, 0],
            [10, 5], [10, 10],
            [5, 10], [0, 10],
            [0, 5],
        ];
        const out = simplifyRing(ring, 0.5);
        expect(out.length).toBe(4);
        for (const corner of [[0, 0], [10, 0], [10, 10], [0, 10]]) {
            expect(out).toContainEqual(corner);
        }
    });

    it('keeps rings under tolerance intact at minimum 3 points', () => {
        const tri = [[0, 0], [4, 0], [2, 3]];
        expect(simplifyRing(tri, 10).length).toBeGreaterThanOrEqual(3);
    });
});

describe('ringsToLocal', () => {
    it('maps pixel rings to centered local coords at the given scale', () => {
        const polys: SlicePolygon[] = [{
            outer: [[16, 16], [48, 16], [48, 48], [16, 48]],
            holes: [[[24, 24], [40, 24], [40, 40], [24, 40]]],
        }];
        // 64×64 image, 32 px per local unit → square spans -0.5..0.5
        const local = ringsToLocal(polys, 64, 64, 32);
        expect(local[0].outer[0][0]).toBeCloseTo(-0.5);
        expect(local[0].outer[0][1]).toBeCloseTo(-0.5);
        expect(local[0].outer[2][0]).toBeCloseTo(0.5);
        expect(local[0].outer[2][1]).toBeCloseTo(0.5);
        expect(local[0].holes[0][0][0]).toBeCloseTo(-0.25);
    });

    it('flips y when flipY is set (GL readPixels row order)', () => {
        const polys: SlicePolygon[] = [{ outer: [[32, 0], [32, 64]], holes: [] }];
        const local = ringsToLocal(polys, 64, 64, 32, true);
        expect(local[0].outer[0][1]).toBeCloseTo(1);   // top row → +y
        expect(local[0].outer[1][1]).toBeCloseTo(-1);  // bottom row → -y
    });
});

// ---- extractSliceColor -------------------------------------------------

describe('extractSliceColor', () => {
    it('returns the exact color for a uniform buffer', () => {
        const buf = rgba(Array(16).fill([60, 120, 180, 255]));
        expect(extractSliceColor(buf, { mode: 'average' })).toBe('#3c78b4');
    });

    it('averages across covered pixels; dominant picks the majority', () => {
        const pixels = [
            ...Array(6).fill([255, 0, 0, 255]),
            ...Array(4).fill([0, 0, 255, 255]),
        ];
        const buf = rgba(pixels);
        expect(extractSliceColor(buf, { mode: 'average' })).toBe('#990066');
        expect(extractSliceColor(buf, { mode: 'dominant' })).toBe('#ff0000');
    });

    it('ignores transparent pixels', () => {
        const pixels = [
            ...Array(4).fill([255, 0, 0, 255]),
            ...Array(12).fill([0, 255, 0, 0]),
        ];
        expect(extractSliceColor(rgba(pixels), { mode: 'average' })).toBe('#ff0000');
    });

    it('returns null when nothing is covered', () => {
        const buf = rgba(Array(8).fill([10, 10, 10, 0]));
        expect(extractSliceColor(buf, { mode: 'average' })).toBeNull();
    });

    it('applies lightness and saturation adjustments', () => {
        const red = rgba(Array(4).fill([200, 40, 40, 255]));
        const base = extractSliceColor(red, { mode: 'average' })!;
        const lighter = extractSliceColor(red, { mode: 'average', lightAdjust: 1.4 })!;
        const desat = extractSliceColor(red, { mode: 'average', satAdjust: 0 })!;
        expect(lighter).not.toBe(base);
        // Desaturated to 0 → gray (r === g === b).
        expect(desat.slice(1, 3)).toBe(desat.slice(3, 5));
        expect(desat.slice(3, 5)).toBe(desat.slice(5, 7));
    });
});

// ---- computeSlicePlan ---------------------------------------------------

describe('computeSlicePlan', () => {
    it('produces N slabs with cut heights at slab centers', () => {
        const plan = computeSlicePlan({ min: 0, max: 10 }, 5);
        expect(plan).toHaveLength(5);
        expect(plan[0].band).toEqual([0, 2]);
        expect(plan[0].cut).toBeCloseTo(1);
        expect(plan[4].band).toEqual([8, 10]);
        expect(plan[4].cut).toBeCloseTo(9);
    });

    it('handles a single slice and degenerate height', () => {
        expect(computeSlicePlan({ min: 2, max: 6 }, 1)).toHaveLength(1);
        expect(computeSlicePlan({ min: 3, max: 3 }, 4)).toHaveLength(0);
        expect(computeSlicePlan({ min: 0, max: 10 }, 0)).toHaveLength(0);
    });
});
