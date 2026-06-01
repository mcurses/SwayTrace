/**
 * P091 — shared "is the user typing in a text input?" predicate.
 *
 * Every window/document `keydown` listener in the runtime needs to skip
 * its action when focus is in a real text editor — otherwise typing
 * "U" closes the UI, pressing space scrolls the page, etc. Centralising
 * the check means new hotkeys are immune by default the moment they
 * route through any of the wired listeners.
 *
 * The check covers:
 *   - <input>           (excluding type=button/checkbox/submit/etc.)
 *   - <textarea>
 *   - any element with contentEditable=true (rich text widgets,
 *     Mantine's RichTextEditor, etc.)
 */

const NON_TEXT_INPUT_TYPES = new Set([
    'button',
    'submit',
    'reset',
    'checkbox',
    'radio',
    'file',
    'image',
    'hidden',
    'range',
    'color',
]);

export function eventTargetIsTextInput(e: Event): boolean {
    const t = e.target as (HTMLElement & { type?: string }) | null;
    if (!t) return false;
    const tag = t.tagName;
    if (tag === 'TEXTAREA') return true;
    if (tag === 'INPUT') {
        const type = (t.type ?? 'text').toLowerCase();
        return !NON_TEXT_INPUT_TYPES.has(type);
    }
    if (t.isContentEditable === true) return true;
    return false;
}
