import { DEFAULT_BINDINGS, isActionDown, Action } from './input/Controls';
import { eventTargetIsTextInput } from './utils/Dom';

export enum InputType {
    KEYBOARD,
}

export class InputController {
    private type: InputType;
    private codesDown: Set<string> = new Set();
    private onKeyDown: (e: KeyboardEvent) => void;
    private onKeyUp: (e: KeyboardEvent) => void;
    private keyHandlers: Map<string, Function> = new Map();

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

    getActions(): { ACCELERATE: boolean; BRAKE: boolean; LEFT: boolean; RIGHT: boolean; HANDBRAKE: boolean; BOOST: boolean } {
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

    getCompatKeysFromActions(actions: { ACCELERATE: boolean; BRAKE: boolean; LEFT: boolean; RIGHT: boolean; HANDBRAKE: boolean; BOOST: boolean }): Record<string, boolean> {
        return {
            'ArrowUp': actions.ACCELERATE,
            'ArrowDown': actions.BRAKE,
            'ArrowLeft': actions.LEFT,
            'ArrowRight': actions.RIGHT,
            'Space': actions.HANDBRAKE,
        };
    }

    setKey(key: string, value: boolean) {
    }

    getKeys() {
        const actions = this.getActions();
        return this.getCompatKeysFromActions(actions);
    }
}
