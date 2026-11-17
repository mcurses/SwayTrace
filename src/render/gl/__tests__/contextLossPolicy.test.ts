import { describe, expect, it } from '@jest/globals';
import { shouldLatchPermanentLoss } from '../contextLossPolicy';

describe('when a lost graphics context means "give up for good"', () => {
    it('four losses in ten seconds do not latch, the fifth does', () => {
        const stamps: number[] = [];
        expect([0, 1000, 2000, 3000].map((t) => shouldLatchPermanentLoss(stamps, t))).toEqual([false, false, false, false]);
        expect(shouldLatchPermanentLoss(stamps, 4000)).toBe(true);
    });

    it('losses spread over a long session never latch', () => {
        const stamps: number[] = [];
        for (let i = 0; i < 40; i++) {
            expect(shouldLatchPermanentLoss(stamps, i * 60_000)).toBe(false);
        }
        expect(stamps.length).toBe(1);
    });

    it('only losses inside the last ten seconds count', () => {
        const stamps: number[] = [];
        [0, 100, 200, 300].forEach((t) => shouldLatchPermanentLoss(stamps, t));
        // 10.2 s later the first three have aged out.
        expect(shouldLatchPermanentLoss(stamps, 10_250)).toBe(false);
        expect(stamps).toEqual([300, 10_250]);
    });
});
