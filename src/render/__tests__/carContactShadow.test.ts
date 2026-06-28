/**
 * E50 S50.1 — the car casts a contact shadow ONLY on its own layer, with a
 * visible height, and never projects down onto lower layers.
 */
import { describe, expect, it } from '@jest/globals';
import { carContactShadow } from '../carContactShadow';
import { CAR_SHADOW_HEIGHT } from '../geometry';

describe('carContactShadow — own-layer contact shadow (E50)', () => {
    it('casts on the car own layer with a visible height', () => {
        const r = carContactShadow(0, 0, 0);
        expect(r.cast).toBe(true);
        expect(r.height).toBe(CAR_SHADOW_HEIGHT);
    });

    it('does NOT cast on a layer BELOW the car (no downward projection — the key fix)', () => {
        // Car on the bridge (layer 1), receiver = layer 0 below it.
        const r = carContactShadow(1, 0, 0);
        expect(r.cast).toBe(false);
        expect(r.height).toBe(0);
    });

    it('casts on the car own layer when elevated (bridge surface)', () => {
        const r = carContactShadow(1, 1, 0);
        expect(r.cast).toBe(true);
        expect(r.height).toBe(CAR_SHADOW_HEIGHT);
    });

    it('does NOT cast on a layer ABOVE the car', () => {
        expect(carContactShadow(0, 1, 0).cast).toBe(false);
    });

    it('a jump (carZ) lengthens the contact shadow', () => {
        const grounded = carContactShadow(0, 0, 0).height;
        const airborne = carContactShadow(0, 0, 30).height;
        expect(airborne).toBe(CAR_SHADOW_HEIGHT + 30);
        expect(airborne).toBeGreaterThan(grounded);
    });

    it('clamps negative carZ to 0', () => {
        expect(carContactShadow(0, 0, -5).height).toBe(CAR_SHADOW_HEIGHT);
    });

    it('the contact height is large enough to clear the car body (far more than the legacy 1.5)', () => {
        // Must exceed ~half a car length so the offset (height/elevation)
        // peeks out from under the body even at the highest midday elevation.
        expect(carContactShadow(0, 0, 0).height).toBeGreaterThan(15);
    });

    it('tolerates float drift in renderLayer (rounds to own layer)', () => {
        expect(carContactShadow(1.02, 1, 0).cast).toBe(true);
        expect(carContactShadow(0.98, 1, 0).cast).toBe(true);
        expect(carContactShadow(0.4, 1, 0).cast).toBe(false); // mid-ramp, rounds to 0
    });

    it('skips non-finite render layer', () => {
        expect(carContactShadow(NaN, 0, 0).cast).toBe(false);
    });
});
