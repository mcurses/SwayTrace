/** E63.7 — the wording of the editor's confirmations, in one place. */
export interface ConfirmRequest {
    title: string;
    message: string;
    confirmLabel: string;
    cancelLabel?: string;
    /** The action destroys something: the confirm button is red. */
    danger?: boolean;
}

/** More than this many nodes or mountains deleted at once asks first. */
export const DELETE_CONFIRM_ABOVE = 5;

export function needsDeleteConfirmation(count: number): boolean {
    return count > DELETE_CONFIRM_ABOVE;
}

export function deleteManyPrompt(what: 'nodes' | 'mountains', count: number): ConfirmRequest {
    return {
        title: `Delete ${what}?`,
        message: `Delete ${count} ${what}? Can be undone with Cmd+Z.`,
        confirmLabel: 'Delete',
        danger: true,
    };
}

export function importOverPrompt(fileName: string): ConfirmRequest {
    return {
        title: 'Import over the current track?',
        message: `Import "${fileName}"? This replaces the current track in the editor. You can undo with Cmd+Z.`,
        confirmLabel: 'Import',
        danger: true,
    };
}

export function rebuildPrompt(): ConfirmRequest {
    return {
        title: 'Rebuild from the centerline?',
        message: 'Discard manual bounds and rebuild from the centerline? This can be undone with Cmd+Z.',
        confirmLabel: 'Discard and rebuild',
        danger: true,
    };
}
