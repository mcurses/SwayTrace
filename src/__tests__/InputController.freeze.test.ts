/**
 * E53.2 — input freeze during race countdown. Frozen input reports
 * all-idle actions and zeroed analog so neither keyboard nor touch can
 * move the car before GO.
 */
import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';
import { InputController, InputType } from '../InputController';

describe('InputController.setFrozen (E53.2)', () => {
    let listeners: Record<string, (e: any) => void>;
    let ic: InputController;

    beforeEach(() => {
        listeners = {};
        (global as any).window = {
            addEventListener: (name: string, fn: any) => { listeners[name] = fn; },
            removeEventListener: () => {},
        };
        ic = new InputController(InputType.KEYBOARD);
    });

    afterEach(() => {
        delete (global as any).window;
    });

    function pressAccelerate() {
        listeners['keydown']?.({ code: 'ArrowUp', target: null, preventDefault: () => {} });
    }

    it('frozen: held keys report as idle actions', () => {
        pressAccelerate();
        expect(ic.getActions().ACCELERATE).toBe(true);
        ic.setFrozen(true);
        expect(ic.getActions().ACCELERATE).toBe(false);
    });

    it('frozen: analog reads as zeros', () => {
        ic.setAnalog({ throttle: 1, steer: -0.5 });
        ic.setFrozen(true);
        expect(ic.getAnalog().throttle).toBe(0);
        expect(ic.getAnalog().steer).toBe(0);
    });

    it('unfreezing restores still-held inputs immediately', () => {
        pressAccelerate();
        ic.setAnalog({ throttle: 0.8 });
        ic.setFrozen(true);
        ic.setFrozen(false);
        expect(ic.getActions().ACCELERATE).toBe(true);
        expect(ic.getAnalog().throttle).toBe(0.8);
    });
});
