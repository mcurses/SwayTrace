import { describe, expect, test } from '@jest/globals';
import { computeAbsoluteSteering } from '../absoluteSteering';

describe('computeAbsoluteSteering', () => {
    test('magnitude=0 → no steer, no throttle', () => {
        const o = computeAbsoluteSteering({ aimX: 1, aimY: 0, aimMagnitude: 0, carAngle: 0 });
        expect(o.steer).toBe(0);
        expect(o.throttle).toBe(0);
    });

    test('pushing DOWN with car already facing down → no steer correction', () => {
        // angle=0 means car forward = (0, +1) = down. aim=(0, +1) = same.
        const o = computeAbsoluteSteering({ aimX: 0, aimY: 1, aimMagnitude: 0.5, carAngle: 0 });
        expect(Math.abs(o.deltaAngle)).toBeLessThan(1e-6);
        expect(o.steer).toBeCloseTo(0, 5);
        expect(o.throttle).toBe(0.5);
    });

    test('pushing UP while facing down → max-magnitude steer (180° turn)', () => {
        const o = computeAbsoluteSteering({ aimX: 0, aimY: -1, aimMagnitude: 1, carAngle: 0 });
        expect(Math.abs(o.deltaAngle)).toBeCloseTo(Math.PI, 4);
        expect(Math.abs(o.steer)).toBe(1);
        expect(o.throttle).toBe(1);
    });

    test('pushing RIGHT while facing down → steer right', () => {
        // Right in screen = +X. Target angle = atan2(-1, 0) = -π/2.
        // delta = -π/2 - 0 = -π/2. With aggressiveness 6, raw = -π/2 * 6 = -9.4 → clamp to -1.
        const o = computeAbsoluteSteering({ aimX: 1, aimY: 0, aimMagnitude: 1, carAngle: 0 });
        expect(o.deltaAngle).toBeCloseTo(-Math.PI / 2, 4);
        // Negative delta → negative raw → clamps to -1 (left steer).
        // BUT in Car.handleInput, ArrowLeft DECREASES angle and ArrowRight INCREASES it.
        // To make angle go from 0 to -π/2 (i.e. decrease), we steer LEFT (negative).
        // Forward vector with angle = -π/2 → (-sin(-π/2), cos(-π/2)) = (1, 0) = +X = right. ✓
        expect(o.steer).toBe(-1);
        expect(o.throttle).toBe(1);
    });

    test('pushing LEFT while facing down → steer right (+angle)', () => {
        // Left in screen = -X. Target angle = atan2(1, 0) = +π/2.
        // delta = +π/2 → raw = +π/2 * 6 → clamps to +1 (right steer = +angle).
        const o = computeAbsoluteSteering({ aimX: -1, aimY: 0, aimMagnitude: 1, carAngle: 0 });
        expect(o.deltaAngle).toBeCloseTo(Math.PI / 2, 4);
        expect(o.steer).toBe(1);
    });

    test('small delta → proportional steer (no saturation)', () => {
        // 5° heading delta. With aggressiveness 6, raw = (5 * π/180) * 6 ≈ 0.52 (< 1).
        const o = computeAbsoluteSteering({
            aimX: 0, aimY: 1, aimMagnitude: 0.7, carAngle: -5 * Math.PI / 180,
        });
        expect(o.deltaAngle).toBeCloseTo(5 * Math.PI / 180, 4);
        expect(o.steer).toBeCloseTo(5 * Math.PI / 180 * 6, 4);
        expect(o.throttle).toBe(0.7);
    });

    test('wraps angle deltas past ±π correctly', () => {
        // Car heading just past +π (effectively -π), target at -π+ε → small delta, NOT ~2π
        const o = computeAbsoluteSteering({
            aimX: 0, aimY: -1, aimMagnitude: 1,
            carAngle: -Math.PI + 0.1, // facing nearly up but slightly to the right side of up
        });
        // Target = atan2(0, -1) = π.  delta should wrap to about -0.1, not 2π-0.1.
        expect(Math.abs(o.deltaAngle)).toBeLessThan(0.5);
    });

    test('magnitude=0.3 → throttle=0.3', () => {
        const o = computeAbsoluteSteering({ aimX: 0, aimY: 1, aimMagnitude: 0.3, carAngle: 0 });
        expect(o.throttle).toBe(0.3);
    });
});
