import { isActionDown } from './input/Controls';
import { eventTargetIsTextInput } from './utils/Dom';

export enum InputType {
    KEYBOARD,
}

export interface Actions {
    ACCELERATE: boolean;
    BRAKE: boolean;
    LEFT: boolean;
    RIGHT: boolean;
    HANDBRAKE: boolean;
    BOOST: boolean;
}

/**
 * E42.2 — analog input values from a touch joystick / pedals. All
 * fields are scalar magnitudes in [0, 1] except `steer` which is in
 * [-1, +1] (negative = left). When any field is non-zero it overrides
 * the matching digital keyboard action in the merged keys dict — so
 * the game can be driven by keyboard, touch, or a mix.
 *
 * P118 — added `aimX`, `aimY`, `aimMagnitude` for absolute-direction
 * touch steering. When `aimMagnitude > 0`, the GameLoopDriver
 * computes `steer` + `throttle` from the joystick's screen-space
 * aim vector relative to the local car's heading: pushing UP on the
 * stick makes the car turn to face UP on screen and accelerate, etc.
 * (steer-by-direction, not steer-by-axis). The legacy `steer`/
 * `throttle` fields stay as a fallback for desktop / keyboard.
 */
export interface AnalogActions {
    steer: number;        // [-1, +1]
    throttle: number;     // [0, 1]
    brake: number;        // [0, 1]
    handbrake: number;    // [0, 1]
    /** P118 — screen-space aim direction X (+1 = right). */
    aimX: number;
    /** P118 — screen-space aim direction Y (+1 = down). */
    aimY: number;
    /** P118 — joystick push strength = throttle when in absolute-direction mode. */
    aimMagnitude: number;
}

const ZERO_ANALOG: AnalogActions = {
    steer: 0, throttle: 0, brake: 0, handbrake: 0,
    aimX: 0, aimY: 0, aimMagnitude: 0,
};

const clamp = (v: number, lo: number, hi: number): number =>
    v < lo ? lo : v > hi ? hi : v;

/**
 * Pure helper — merges digital keyboard actions and analog touch input
 * into the Car's keys dict. Analog values win when non-zero; keyboard
 * fills in otherwise. Numeric values on ArrowUp/Down/Left/Right encode
 * magnitude (0..1); `Car.handleInput` reads them as scalar multipliers
 * on engineForce / turnRate.
 */
export function mergeActionsToKeys(
    actions: Actions,
    analog: AnalogActions,
): Record<string, number> {
    const steer = clamp(analog.steer, -1, 1);
    const throttle = clamp(analog.throttle, 0, 1);
    const brake = clamp(analog.brake, 0, 1);
    const handbrake = clamp(analog.handbrake, 0, 1);
    return {
        'ArrowUp':    throttle > 0  ? throttle  : (actions.ACCELERATE ? 1 : 0),
        'ArrowDown':  brake    > 0  ? brake     : (actions.BRAKE      ? 1 : 0),
        'ArrowLeft':  steer    < 0  ? -steer    : (actions.LEFT       ? 1 : 0),
        'ArrowRight': steer    > 0  ? steer     : (actions.RIGHT      ? 1 : 0),
        'Space':      handbrake > 0 ? handbrake : (actions.HANDBRAKE  ? 1 : 0),
    };
}

export class InputController {
    private type: InputType;
    private codesDown: Set<string> = new Set();
    private onKeyDown: (e: KeyboardEvent) => void;
    private onKeyUp: (e: KeyboardEvent) => void;
    private keyHandlers: Map<string, Function> = new Map();
    private analog: AnalogActions = { ...ZERO_ANALOG };
    // E53.2 — race-countdown freeze: while set, actions read all-idle
    // and analog reads zeros (keys stay tracked so unfreezing restores
    // still-held inputs instantly).
    private frozen = false;

    constructor(type: InputType) {
        this.type = type;

        this.onKeyDown = (e: KeyboardEvent) => {
            // P091 — if the user is typing in a text input, suppress
            // BOTH the action codesDown.add AND the hotkey dispatch.
            // We don't preventDefault on Space so the input still
            // receives the space character.
            if (eventTargetIsTextInput(e)) return;

            const code = e.code || '';
            if (code) {
                this.codesDown.add(code);
            }
            if (code === 'Space') {
                e.preventDefault();
            }

            const handler = this.keyHandlers.get(code);
            if (handler) {
                handler();
            }
        };

        this.onKeyUp = (e: KeyboardEvent) => {
            // P091 — always update codesDown on keyup regardless of
            // target. If a key was held with body focus, then focus
            // shifted to an input mid-press, keyup would otherwise
            // leave the action permanently stuck. preventDefault on
            // Space is still skipped while typing so the input gets
            // the space char.
            const code = e.code || '';
            if (code) {
                this.codesDown.delete(code);
            }
            if (code === 'Space' && !eventTargetIsTextInput(e)) {
                e.preventDefault();
            }
        };

        window.addEventListener('keydown', this.onKeyDown);
        window.addEventListener('keyup', this.onKeyUp);
    }

    setType(type: InputType): void {
        this.type = type;
    }

    handleKey(name: string, handler: Function) {
        this.keyHandlers.set(name, handler);
    }

    handleKeyP(handler: Function) {
        this.handleKey('KeyP', handler);
    }

    destroy() {
        window.removeEventListener('keydown', this.onKeyDown);
        window.removeEventListener('keyup', this.onKeyUp);
    }

    getCodesDown(): Set<string> {
        return new Set(this.codesDown);
    }

    /** E53.2 — freeze/unfreeze all driving input (race countdown). */
    setFrozen(frozen: boolean): void {
        this.frozen = frozen;
    }

    getActions(): Actions {
        if (this.frozen) {
            return {
                ACCELERATE: false, BRAKE: false, LEFT: false,
                RIGHT: false, HANDBRAKE: false, BOOST: false,
            };
        }
        const d = this.getCodesDown();
        return {
            ACCELERATE: isActionDown(d, 'ACCELERATE'),
            BRAKE: isActionDown(d, 'BRAKE'),
            LEFT: isActionDown(d, 'LEFT'),
            RIGHT: isActionDown(d, 'RIGHT'),
            HANDBRAKE: isActionDown(d, 'HANDBRAKE'),
            BOOST: isActionDown(d, 'BOOST'),
        };
    }

    /** E42.2 — push analog values from the touch overlay. Partial OK. */
    setAnalog(partial: Partial<AnalogActions>): void {
        if (partial.steer !== undefined) this.analog.steer = clamp(partial.steer, -1, 1);
        if (partial.throttle !== undefined) this.analog.throttle = clamp(partial.throttle, 0, 1);
        if (partial.brake !== undefined) this.analog.brake = clamp(partial.brake, 0, 1);
        if (partial.handbrake !== undefined) this.analog.handbrake = clamp(partial.handbrake, 0, 1);
        if (partial.aimX !== undefined) this.analog.aimX = clamp(partial.aimX, -1, 1);
        if (partial.aimY !== undefined) this.analog.aimY = clamp(partial.aimY, -1, 1);
        if (partial.aimMagnitude !== undefined) this.analog.aimMagnitude = clamp(partial.aimMagnitude, 0, 1);
    }

    /** Snapshot of current analog input — used by GameLoopDriver / probes. */
    getAnalog(): AnalogActions {
        if (this.frozen) return { ...ZERO_ANALOG };
        return { ...this.analog };
    }

    getCompatKeysFromActions(actions: Actions): Record<string, number> {
        return mergeActionsToKeys(actions, this.analog);
    }

    setKey(_key: string, _value: boolean) {
        // legacy no-op (kept for old callers, no usage in current code paths)
    }

    getKeys() {
        return this.getCompatKeysFromActions(this.getActions());
    }
}
