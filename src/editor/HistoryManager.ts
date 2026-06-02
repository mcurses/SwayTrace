/**
 * Thin wrapper around `EditorHistory<TrackBundle>` for EditorManager.
 * Owns the lazy-init pattern, the commit-and-refresh sequence, and
 * the undo/redo button state sync. Extracted in E37.1.
 *
 * The actual "restore a snapshot" logic stays on EditorManager because
 * it reaches deep into editorState, editorPath, selection, and editor
 * UI — not history's concern.
 */
import { EditorHistory } from './EditorHistory';
import { TrackBundle } from './EditorState';
import { IEditorChrome } from './editorChromeTypes';

export class HistoryManager {
    private history: EditorHistory<TrackBundle> | null = null;

    /** Lazy-init: idempotent first call seeds the initial snapshot. */
    ensure(initialBundle: TrackBundle): void {
        if (!this.history) {
            this.history = new EditorHistory<TrackBundle>(initialBundle);
        }
    }

    /** Push a new snapshot tagged with a `kind` debug label. */
    commit(bundle: TrackBundle, kind: string): void {
        this.ensure(bundle);
        this.history?.push(bundle, kind);
    }

    /** Pop one step back; returns the snapshot to restore (or null). */
    undo(): TrackBundle | null {
        return this.history?.undo() ?? null;
    }

    /** Step forward; returns the snapshot to restore (or null). */
    redo(): TrackBundle | null {
        return this.history?.redo() ?? null;
    }

    canUndo(): boolean { return this.history?.canUndo() ?? false; }
    canRedo(): boolean { return this.history?.canRedo() ?? false; }

    /** Push current undo/redo enablement into the editor chrome. */
    syncUI(ui: IEditorChrome | null): void {
        if (!ui) return;
        ui.setUndoState(this.canUndo(), this.canRedo());
    }
}
