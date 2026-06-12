import { describe, expect, it } from '@jest/globals';
import { firstAboveIndex, splitLayers } from '../splitLayers';

describe('splitLayers (E46 car-layer occlusion)', () => {
    it('partitions a mid-stack car: below ≤ split, above > split', () => {
        const r = splitLayers([0, 1, 2, 3], 1);
        expect(r.below).toEqual([0, 1]);
        expect(r.above).toEqual([2, 3]);
    });

    it('car on the top layer → everything below, nothing above', () => {
        const r = splitLayers([0, 1, 2], 2);
        expect(r.below).toEqual([0, 1, 2]);
        expect(r.above).toEqual([]);
    });

    it('car above the top layer → still everything below', () => {
        const r = splitLayers([0, 1, 2], 5);
        expect(r.above).toEqual([]);
    });

    it('car below all layers (negative split) → everything above', () => {
        const r = splitLayers([0, 1, 2], -1);
        expect(r.below).toEqual([]);
        expect(r.above).toEqual([0, 1, 2]);
    });

    it('handles negative layers (deep background) on the below side', () => {
        const r = splitLayers([-5, -1, 0, 3], 0);
        expect(r.below).toEqual([-5, -1, 0]);
        expect(r.above).toEqual([3]);
    });

    it('empty layer list', () => {
        const r = splitLayers([], 0);
        expect(r.below).toEqual([]);
        expect(r.above).toEqual([]);
    });
});

describe('firstAboveIndex', () => {
    it('returns the index of the first layer strictly above the split', () => {
        expect(firstAboveIndex([0, 1, 2, 3], 1)).toBe(2);
        expect(firstAboveIndex([-2, 0, 4], 0)).toBe(2);
    });

    it('returns length when the car is on/above the top layer', () => {
        expect(firstAboveIndex([0, 1, 2], 2)).toBe(3);
        expect(firstAboveIndex([0, 1, 2], 9)).toBe(3);
    });

    it('returns 0 when every layer is above the split', () => {
        expect(firstAboveIndex([0, 1, 2], -1)).toBe(0);
    });

    it('returns 0 for an empty list', () => {
        expect(firstAboveIndex([], 0)).toBe(0);
    });
});
