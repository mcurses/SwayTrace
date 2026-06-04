import { describe, expect, test } from '@jest/globals';
import { computeJoystick, applyDeadZone } from '../joystickMath';

describe('computeJoystick', () => {
    test('thumb at origin → zero output, stick at origin', () => {
        const o = computeJoystick({
            originX: 100, originY: 200, currentX: 100, currentY: 200, maxRadius: 60,
        });
        expect(o.x).toBe(0);
        expect(o.y).toBe(0);
        expect(o.magnitude).toBe(0);
        expect(o.stickX).toBe(100);
        expect(o.stickY).toBe(200);
    });

    test('full right at rim → x=+1, y=0, magnitude=1', () => {
        const o = computeJoystick({
            originX: 100, originY: 200, currentX: 160, currentY: 200, maxRadius: 60,
        });
        expect(o.x).toBeCloseTo(1, 5);
        expect(o.y).toBeCloseTo(0, 5);
        expect(o.magnitude).toBeCloseTo(1, 5);
        expect(o.stickX).toBeCloseTo(160, 5);
    });

    test('beyond rim → clamps to magnitude=1, stick draws at rim', () => {
        const o = computeJoystick({
            originX: 100, originY: 200, currentX: 300, currentY: 200, maxRadius: 60,
        });
        expect(o.magnitude).toBe(1);
        expect(o.x).toBeCloseTo(1, 5);
        // Stick clamps to rim distance (60) from origin
        expect(o.stickX).toBeCloseTo(160, 5);
    });

    test('half right → x=+0.5, magnitude=0.5', () => {
        const o = computeJoystick({
            originX: 100, originY: 200, currentX: 130, currentY: 200, maxRadius: 60,
        });
        expect(o.x).toBeCloseTo(0.5, 5);
        expect(o.magnitude).toBeCloseTo(0.5, 5);
    });

    test('diagonal at rim → x and y both ~0.707, magnitude=1', () => {
        // 45° at full radius — dist = 60, so dx=dy=60/√2≈42.43
        const d = 60 / Math.sqrt(2);
        const o = computeJoystick({
            originX: 100, originY: 200, currentX: 100 + d, currentY: 200 + d, maxRadius: 60,
        });
        expect(o.magnitude).toBeCloseTo(1, 4);
        expect(o.x).toBeCloseTo(1 / Math.sqrt(2), 4);
        expect(o.y).toBeCloseTo(1 / Math.sqrt(2), 4);
    });

    test('full left (negative x)', () => {
        const o = computeJoystick({
            originX: 100, originY: 200, currentX: 40, currentY: 200, maxRadius: 60,
        });
        expect(o.x).toBeCloseTo(-1, 5);
        expect(o.magnitude).toBeCloseTo(1, 5);
    });

    test('maxRadius<=0 → defaults to 1 (no divide-by-zero)', () => {
        const o = computeJoystick({
            originX: 100, originY: 200, currentX: 100.5, currentY: 200, maxRadius: 0,
        });
        // dist=0.5, fallback radius=1 → mag=0.5 clamped to 0.5
        expect(o.magnitude).toBeCloseTo(0.5, 5);
    });
});

describe('applyDeadZone', () => {
    test('output below dead zone → zeroed', () => {
        const raw = computeJoystick({
            originX: 100, originY: 100, currentX: 105, currentY: 100, maxRadius: 60,
        });
        // raw.magnitude ≈ 5/60 ≈ 0.083
        const dz = applyDeadZone(raw, 0.15);
        expect(dz.x).toBe(0);
        expect(dz.magnitude).toBe(0);
    });

    test('output above dead zone → rescaled to [0, 1]', () => {
        const raw = computeJoystick({
            originX: 100, originY: 100, currentX: 160, currentY: 100, maxRadius: 60,
        });
        // raw.magnitude = 1
        const dz = applyDeadZone(raw, 0.2);
        // rescaled: (1 - 0.2) / (1 - 0.2) = 1
        expect(dz.magnitude).toBeCloseTo(1, 5);
        expect(dz.x).toBeCloseTo(1, 5);
    });

    test('exactly at dead zone → still zero', () => {
        const raw = { x: 0.2, y: 0, magnitude: 0.2, stickX: 0, stickY: 0 };
        const dz = applyDeadZone(raw, 0.2);
        expect(dz.magnitude).toBe(0);
    });
});
