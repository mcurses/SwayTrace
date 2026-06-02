import { describe, expect, it } from '@jest/globals';
import Vector from '../../../utils/Vector';
import { closestPointOnLine, computeSignedArea } from '../trackGeometryQueries';

describe('closestPointOnLine', () => {
    it('returns the perpendicular foot when it lies on the segment', () => {
        const a = new Vector(0, 0);
        const b = new Vector(10, 0);
        const p = new Vector(5, 5);
        const r = closestPointOnLine(a, b, p);
        expect(r.x).toBeCloseTo(5);
        expect(r.y).toBeCloseTo(0);
    });

    it('clamps to the start when the foot would be before it', () => {
        const a = new Vector(0, 0);
        const b = new Vector(10, 0);
        const p = new Vector(-3, 4);
        const r = closestPointOnLine(a, b, p);
        expect(r.x).toBeCloseTo(0);
        expect(r.y).toBeCloseTo(0);
    });

    it('clamps to the end when the foot would be past it', () => {
        const a = new Vector(0, 0);
        const b = new Vector(10, 0);
        const p = new Vector(20, -5);
        const r = closestPointOnLine(a, b, p);
        expect(r.x).toBeCloseTo(10);
        expect(r.y).toBeCloseTo(0);
    });
});

describe('computeSignedArea', () => {
    it('returns 0 for fewer than 3 points', () => {
        expect(computeSignedArea([])).toBe(0);
        expect(computeSignedArea([[0, 0]])).toBe(0);
        expect(computeSignedArea([[0, 0], [1, 0]])).toBe(0);
    });

    it('returns positive for CCW polygons', () => {
        // Unit square traversed CCW: (0,0) → (1,0) → (1,1) → (0,1)
        const area = computeSignedArea([[0, 0], [1, 0], [1, 1], [0, 1]]);
        expect(area).toBe(1);
    });

    it('returns negative for CW polygons', () => {
        // Same square traversed CW.
        const area = computeSignedArea([[0, 0], [0, 1], [1, 1], [1, 0]]);
        expect(area).toBe(-1);
    });

    it('handles a triangle correctly', () => {
        const area = computeSignedArea([[0, 0], [4, 0], [0, 3]]);
        expect(area).toBe(6);
    });
});
