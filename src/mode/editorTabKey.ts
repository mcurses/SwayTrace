/**
 * Decides whether the editor may use Tab for its 2.5D preview toggle.
 *
 * The editor used to take every Tab press, so the keyboard could not move
 * between its buttons and dialogs at all. It now takes Tab only when the
 * press cannot mean "move focus": no modifier held, no dialog open, and
 * nothing focusable focused (focus on the page or the editor canvas).
 */
export interface TabKeyContext {
    shiftKey: boolean;
    ctrlKey: boolean;
    altKey: boolean;
    metaKey: boolean;
    /** tagName of document.activeElement, or null when nothing has focus. */
    activeTag: string | null;
    /** A dialog or menu is open on top of the editor. */
    dialogOpen: boolean;
}

export function editorOwnsTab(ctx: TabKeyContext): boolean {
    if (ctx.shiftKey || ctx.ctrlKey || ctx.altKey || ctx.metaKey) return false;
    if (ctx.dialogOpen) return false;
    const tag = (ctx.activeTag ?? '').toUpperCase();
    return tag === '' || tag === 'BODY' || tag === 'HTML' || tag === 'CANVAS';
}

export const EDITOR_DIALOG_SELECTOR = '[role="dialog"], [role="menu"], #editor-bridge-wizard';
