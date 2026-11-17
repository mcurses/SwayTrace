/**
 * Pure helpers for the track manager's actions, kept out of the React
 * component so they can be unit-tested.
 */
import { newTrackDraft, NewTrackChoice } from '../editor/trackTemplates';
import type { TrackBundle } from '../editor/EditorState';

/** The confirm text for deleting tracks: names the track when it is a single one. */
export function deleteConfirmMessage(displayNames: string[]): string {
    if (displayNames.length === 1) {
        return `Delete "${displayNames[0]}"? This cannot be undone.`;
    }
    return `Delete ${displayNames.length} tracks? This cannot be undone.`;
}

export type TrackKind = 'builtin' | 'custom' | 'community';

/** The whole toolbar: nothing here acts on a single track. */
export type ToolbarActionId = 'new' | 'import' | 'browse';
export const TOOLBAR_ACTIONS: ReadonlyArray<{ id: ToolbarActionId; label: string }> = [
    { id: 'new', label: 'New track' },
    { id: 'import', label: 'Import from file' },
    { id: 'browse', label: 'Browse community tracks' },
];

export type TrackActionId = 'play' | 'edit' | 'rename' | 'duplicate' | 'publish' | 'export' | 'delete';
export interface TrackMenuAction { id: TrackActionId; label: string; danger?: boolean }

/** What one track's menu offers. A built-in track is never changed: editing it makes a copy. */
export function trackMenuActions(kind: TrackKind): TrackMenuAction[] {
    if (kind === 'custom') {
        return [
            { id: 'play', label: 'Play' },
            { id: 'edit', label: 'Edit' },
            { id: 'rename', label: 'Rename' },
            { id: 'duplicate', label: 'Duplicate' },
            { id: 'publish', label: 'Publish to the server' },
            { id: 'export', label: 'Export to file' },
            { id: 'delete', label: 'Delete', danger: true },
        ];
    }
    return [
        { id: 'play', label: 'Play' },
        { id: 'edit', label: 'Edit a copy' },
        { id: 'export', label: 'Export to file' },
    ];
}

/** The name to store after a rename, or null when there is nothing to change. */
export function cleanTrackName(input: string, currentName: string): string | null {
    const name = input.trim();
    if (name === '' || name === currentName.trim()) return null;
    return name;
}

/**
 * E63.2 — open a new track in the editor as a draft. It is stored only when
 * the creator saves; leaving an untouched empty draft stores nothing.
 */
export function openNewTrack(choice: NewTrackChoice, openEditor: (target: { draft: TrackBundle }) => void): void {
    openEditor({ draft: newTrackDraft(choice) });
}
