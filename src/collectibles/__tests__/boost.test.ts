import { describe, expect, test } from '@jest/globals';
import { applyBoostImpulse, COLLECTIBLE_BOOST_IMPULSE } from "../boost";
import Vector from "../../utils/Vector";

describe("applyBoostImpulse", () => {
    test("adds impulse along current velocity direction when moving", () => {
        const v = new Vector(30, 40); // mag 50, direction (0.6, 0.8)
        const result = applyBoostImpulse(v, 0);
        // +10 along (0.6, 0.8) → +6, +8
        expect(result.x).toBeCloseTo(36, 5);
        expect(result.y).toBeCloseTo(48, 5);
    });

    test("magnitude increases by exactly `impulse` when moving along axis", () => {
        const v = new Vector(50, 0);
        const result = applyBoostImpulse(v, 0, 10);
        expect(result.mag()).toBeCloseTo(60, 5);
    });

    test("uses fallback angle when stationary", () => {
        const v = new Vector(0, 0);
        const result = applyBoostImpulse(v, 0, 10); // angle 0 → +X
        expect(result.x).toBeCloseTo(10, 5);
        expect(result.y).toBeCloseTo(0, 5);
    });

    test("uses fallback angle when very-near-zero velocity", () => {
        const v = new Vector(0.001, 0.001);
        const result = applyBoostImpulse(v, Math.PI / 2, 10); // angle π/2 → +Y
        expect(result.x).toBeCloseTo(0.001, 5);
        expect(result.y).toBeCloseTo(10.001, 4);
    });

    test("stacking — second call adds another impulse in current direction", () => {
        let v = new Vector(50, 0);
        v = applyBoostImpulse(v, 0); // +10 → 60
        v = applyBoostImpulse(v, 0); // +10 → 70
        expect(v.mag()).toBeCloseTo(70, 5);
    });

    test("default impulse uses COLLECTIBLE_BOOST_IMPULSE constant", () => {
        const v = new Vector(50, 0);
        const result = applyBoostImpulse(v, 0); // no impulse arg
        expect(result.mag()).toBeCloseTo(50 + COLLECTIBLE_BOOST_IMPULSE, 5);
    });

    test("does not mutate the input vector", () => {
        const v = new Vector(30, 40);
        applyBoostImpulse(v, 0);
        expect(v.x).toBe(30);
        expect(v.y).toBe(40);
    });
});
