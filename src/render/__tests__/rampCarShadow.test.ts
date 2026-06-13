import { describe, expect, it } from '@jest/globals';
import { rampCarShadowSweep } from '../rampCarShadow';

const CAR_H = 1.5;

describe('rampCarShadowSweep (E48)', () => {
    it('on-ramp: short contact shadow = CAR_HEIGHT + carZ, not skipped', () => {
        for (const t of [0, 0.05, 0.44, 0.5, 0.85, 1]) {
            const r = rampCarShadowSweep(t, 0, CAR_H);
            expect(r.skip).toBe(false);
            expect(r.height).toBeCloseTo(CAR_H);
        }
    });

    it('a jump (carZ > 0) lengthens the contact shadow', () => {
        expect(rampCarShadowSweep(0.5, 30, CAR_H).height).toBeCloseTo(CAR_H + 30);
    });

    it('clamps negative carZ to 0', () => {
        expect(rampCarShadowSweep(0.5, -10, CAR_H).height).toBeCloseTo(CAR_H);
    });

    it('SKIPS a car on the flat road just before the ramp (the 125u-streak bug)', () => {
        // Pre-E48 this t produced recvLayer=-2.48 → headHeight≈125 → giant
        // detached streak. The gate must skip it.
        expect(rampCarShadowSweep(-1.24, 0, CAR_H).skip).toBe(true);
        expect(rampCarShadowSweep(-1.24, 0, CAR_H).height).toBe(0);
    });

    it('SKIPS a car past the high end of the ramp', () => {
        expect(rampCarShadowSweep(2.11, 0, CAR_H).skip).toBe(true);
    });

    it('honours the tolerance at the boundaries', () => {
        expect(rampCarShadowSweep(1.05, 0, CAR_H).skip).toBe(false);  // within tol
        expect(rampCarShadowSweep(1.2, 0, CAR_H).skip).toBe(true);    // beyond tol
        expect(rampCarShadowSweep(-0.05, 0, CAR_H).skip).toBe(false);
        expect(rampCarShadowSweep(-0.2, 0, CAR_H).skip).toBe(true);
    });

    it('skips non-finite t (degenerate projection)', () => {
        expect(rampCarShadowSweep(NaN, 0, CAR_H).skip).toBe(true);
    });
});
