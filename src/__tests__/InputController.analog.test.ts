import { describe, expect, test } from '@jest/globals';
import { mergeActionsToKeys, Actions, AnalogActions } from '../InputController';

const noKeyboard: Actions = {
    ACCELERATE: false, BRAKE: false, LEFT: false, RIGHT: false,
    HANDBRAKE: false, BOOST: false,
};
const zeroAnalog: AnalogActions = { steer: 0, throttle: 0, brake: 0, handbrake: 0, aimX: 0, aimY: 0, aimMagnitude: 0 };

describe('mergeActionsToKeys — keyboard path (analog all zero)', () => {
    test('all keys off → all magnitudes zero', () => {
        const k = mergeActionsToKeys(noKeyboard, zeroAnalog);
        expect(k).toEqual({ ArrowUp: 0, ArrowDown: 0, ArrowLeft: 0, ArrowRight: 0, Space: 0 });
    });

    test('ACCELERATE → ArrowUp = 1, others 0', () => {
        const k = mergeActionsToKeys({ ...noKeyboard, ACCELERATE: true }, zeroAnalog);
        expect(k.ArrowUp).toBe(1);
        expect(k.ArrowDown).toBe(0);
    });

    test('LEFT + RIGHT both → both equal 1 (cancellation handled by physics)', () => {
        const k = mergeActionsToKeys({ ...noKeyboard, LEFT: true, RIGHT: true }, zeroAnalog);
        expect(k.ArrowLeft).toBe(1);
        expect(k.ArrowRight).toBe(1);
    });

    test('HANDBRAKE → Space = 1', () => {
        const k = mergeActionsToKeys({ ...noKeyboard, HANDBRAKE: true }, zeroAnalog);
        expect(k.Space).toBe(1);
    });
});

describe('mergeActionsToKeys — analog path overrides keyboard', () => {
    test('analog.throttle=0.5 → ArrowUp = 0.5 even if ACCELERATE pressed', () => {
        const k = mergeActionsToKeys({ ...noKeyboard, ACCELERATE: true }, { ...zeroAnalog, throttle: 0.5 });
        expect(k.ArrowUp).toBe(0.5);
    });

    test('analog.steer=+0.3 → ArrowRight = 0.3, ArrowLeft = 0', () => {
        const k = mergeActionsToKeys(noKeyboard, { ...zeroAnalog, steer: 0.3 });
        expect(k.ArrowRight).toBeCloseTo(0.3, 5);
        expect(k.ArrowLeft).toBe(0);
    });

    test('analog.steer=-0.7 → ArrowLeft = 0.7, ArrowRight = 0', () => {
        const k = mergeActionsToKeys(noKeyboard, { ...zeroAnalog, steer: -0.7 });
        expect(k.ArrowLeft).toBeCloseTo(0.7, 5);
        expect(k.ArrowRight).toBe(0);
    });

    test('clamps out-of-range analog values', () => {
        const k = mergeActionsToKeys(noKeyboard, { steer: 5, throttle: 2, brake: -1, handbrake: -0.5, aimX: 0, aimY: 0, aimMagnitude: 0 });
        expect(k.ArrowRight).toBe(1);   // clamp(+5, -1, +1) = +1
        expect(k.ArrowUp).toBe(1);      // clamp(2, 0, 1) = 1
        expect(k.ArrowDown).toBe(0);    // clamp(-1, 0, 1) = 0
        expect(k.Space).toBe(0);        // clamp(-0.5, 0, 1) = 0
    });
});

describe('mergeActionsToKeys — mixed (analog steer + keyboard throttle)', () => {
    test('joystick steering + keyboard throttle work together', () => {
        const k = mergeActionsToKeys(
            { ...noKeyboard, ACCELERATE: true },
            { ...zeroAnalog, steer: 0.5 },
        );
        expect(k.ArrowUp).toBe(1);         // keyboard throttle
        expect(k.ArrowRight).toBeCloseTo(0.5, 5); // analog steer
        expect(k.ArrowLeft).toBe(0);
    });

    test('analog zero on one axis falls back to keyboard on that axis', () => {
        const k = mergeActionsToKeys(
            { ...noKeyboard, LEFT: true, ACCELERATE: true },
            { ...zeroAnalog, throttle: 0.4 },
        );
        expect(k.ArrowUp).toBe(0.4);     // analog throttle wins
        expect(k.ArrowLeft).toBe(1);     // keyboard left wins (analog steer = 0)
    });
});
