import { tokens } from './theme';

/**
 * The part of a keyboard event the card handler reads. A real
 * `React.KeyboardEvent` satisfies it, and tests can build one without casts.
 */
export interface CardKeyEvent {
    key: string;
    target: EventTarget;
    currentTarget: EventTarget;
    preventDefault(): void;
}

export interface CardActivationProps {
    role: 'button';
    tabIndex: 0 | -1;
    'aria-label': string;
    'aria-disabled'?: true;
    className: string;
    onKeyDown: (e: CardKeyEvent) => void;
}

/**
 * E64.3 — props that turn a clickable card (or a card's picture) into
 * something a keyboard user can reach with Tab and use with Enter or Space,
 * with the theme's focus ring. Spread them next to the element's onClick.
 *
 * Keys pressed on an inner control (the card's menu, a Report button) are
 * left to that control: only keys aimed at the card itself run the action.
 */
export function cardActivation(
    label: string,
    onActivate: () => void,
    opts: { disabled?: boolean } = {},
): CardActivationProps {
    const disabled = !!opts.disabled;
    return {
        role: 'button',
        tabIndex: disabled ? -1 : 0,
        'aria-label': label,
        ...(disabled ? { 'aria-disabled': true as const } : {}),
        className: tokens.focusClass,
        onKeyDown: (e) => {
            if (disabled || e.target !== e.currentTarget) return;
            if (e.key !== 'Enter' && e.key !== ' ') return;
            e.preventDefault();
            onActivate();
        },
    };
}
