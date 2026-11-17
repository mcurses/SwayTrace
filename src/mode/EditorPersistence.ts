/**
 * E37.3 — editor persistence (save / export / import / load / dirty
 * tracking + fork-before-persist) — extracted verbatim from
 * EditorManager. Pure code move; behaviour unchanged.
 * `this.field` calls route to `this.s.field` (typed-`any` back-ref).
 */
import { showToast } from '../editor/toast';
import { HistoryManager } from '../editor/HistoryManager';
import { Serializer } from '../editor/Serializer';
import { EditorState, TrackBundle } from '../editor/EditorState';
import { BoundsGenerator } from '../editor/BoundsGenerator';
import { Integrations } from '../editor/Integrations';
import { TrackIssuesCache } from '../editor/trackIssuesGate';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type EM = any;

export class EditorPersistence {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    private readonly issues = new TrackIssuesCache();

    constructor(private em: any) {}

    private get s(): EM {
        return this.em as unknown as EM;
    }

    /** True only when the track reached storage. */
    saveCurrent(): boolean {
        if (!this.s.editorState || !this.s.boundsGenerator) {
            showToast('Save failed: editor not ready', 'error');
            return false;
        }
        try {
            this.s.editorState.normalizeToMap(200);
            this.s.ensureDerivedUpToDate();
            const forked = this.maybeForkBeforePersist();
            const bundle = this.s.editorState.toBundle();
            if (!this.s.config.deps.Serializer.saveToLocalStorage(bundle)) {
                // Keep the dirty marker: nothing reached storage.
                showToast('Save failed: browser storage is full or unreadable. Export the track to a file.', 'error', 6000);
                return false;
            }
            this.s.lastSavedAt = this.s.editorState.updatedAt;
            this.s.clearDraft();
            this.refreshDirtyIndicator();
            showToast(forked ? `Forked to: ${bundle.name}` : `Saved: ${bundle.name}`, 'success');
            return true;
        } catch (error) {
            console.error('Save failed:', error);
            showToast(`Save failed: ${error instanceof Error ? error.message : 'unknown error'}`, 'error', 4000);
            return false;
        }
    }


    exportCurrent(): void {
        if (!this.s.editorState || !this.s.boundsGenerator) return;
        
        this.s.editorState.normalizeToMap(200);
        this.s.ensureDerivedUpToDate();
        
        const bundle = this.s.editorState.toBundle();
        this.s.config.deps.Serializer.exportToFile(bundle);
    }


    async importFile(file: File): Promise<void> {
        if (this.s.editorState && (this.s.editorState.centerPath.length > 0 || (this.s.editorState.decorations?.length ?? 0) > 0)) {
            if (!window.confirm(`Import "${file.name}"?\n\nThis replaces the current track in the editor. You can undo with Cmd+Z.`)) {
                return;
            }
        }
        try {
            const bundle = await this.s.config.deps.Serializer.importFromFile(file);
            if (this.s.editorState && this.s.editorPath && this.s.editorUI) {
                // Snapshot BEFORE replacing so Cmd+Z restores the prior track.
                this.s.commitHistory('import-pre');
                this.s.editorState.fromBundle(bundle);
                this.s.editorPath.setNodes(this.s.editorState.centerPath);
                this.s.editorUI.updateValues(this.s.editorState);
                this.s.commitHistory('import');
            }
            if (!this.s.config.deps.Serializer.saveToLocalStorage(bundle)) {
                showToast(`Imported "${bundle.name}" into the editor, but it could not be saved: browser storage is full or unreadable.`, 'error', 6000);
                return;
            }
            this.s.lastSavedAt = this.s.editorState?.updatedAt ?? null;
            this.s.clearDraft();
            this.refreshDirtyIndicator();
            showToast(`Imported: ${bundle.name}`, 'success');
        } catch (error) {
            console.error('Failed to import track:', error);
            showToast(`Import failed: ${error instanceof Error ? error.message : 'unknown error'}`, 'error', 4000);
        }
    }


    loadCustomOrEmpty(sessionTrackName: string): void {
        if (!this.s.editorState || !this.s.editorPath || !this.s.editorUI) return;

        if (this.s.config.deps.Integrations.isCustomTrack(sessionTrackName)) {
            const bundle = this.s.config.deps.Integrations.getCustomTrackBundle(sessionTrackName);
            if (bundle) {
                // The loaded bundle came from storage — treat as clean.
                this.openBundle(bundle, true);
                return;
            }
        }

        // Start with empty track
        this.s.editorState = new this.s.config.deps.EditorState();
        this.s.editorPath.setNodes([]);
        this.s.editorUI.updateValues(this.s.editorState);
        this.s.history = new HistoryManager();
        this.s.history.ensure(this.s.editorState.toBundle());
        this.s.lastSavedAt = this.s.editorState.updatedAt;
        this.refreshDirtyIndicator();
        this.s.refreshUndoButtons();
        this.s.refreshLightUI();
        this.s.refreshBackgroundLayersUI();
    }


    /**
     * E63.2 — open a track that is not in storage (a template, a copy of a
     * built-in). It counts as unsaved until the creator saves it.
     */
    loadDraft(bundle: TrackBundle): void {
        if (!this.s.editorState || !this.s.editorPath || !this.s.editorUI) return;
        this.s.editorState = new this.s.config.deps.EditorState();
        this.openBundle(bundle, false);
    }

    private openBundle(bundle: TrackBundle, fromStorage: boolean): void {
        this.s.editorState.fromBundle(bundle);
        this.s.editorPath.setNodes(this.s.editorState.centerPath);
        this.s.editorUI.updateValues(this.s.editorState);
        // 8.6 — reset history baseline when a fresh track loads.
        this.s.history = new HistoryManager();
        this.s.history.ensure(this.s.editorState.toBundle());
        this.s.lastSavedAt = fromStorage ? this.s.editorState.updatedAt : null;
        this.refreshDirtyIndicator();
        this.s.refreshUndoButtons();
        this.s.refreshLightUI();
        this.s.refreshBackgroundLayersUI();
    }

    maybeForkBeforePersist(): boolean {
        if (!this.s.editorState) return false;
        if (!this.s.editorState.trackId.startsWith('shared_')) return false;
        if (!this.computeDirty()) return false;
        this.s.editorState.forkAsCustom();
        return true;
    }


    computeDirty(): boolean {
        if (!this.s.editorState) return false;
        return this.s.lastSavedAt === null || this.s.editorState.updatedAt > this.s.lastSavedAt;
    }


    /**
     * Called after every change the creator commits, a load, undo/redo and
     * save, never per frame. E63.3 — the track's issues ride along; the
     * cache only re-checks when updatedAt moved and only tells the chrome
     * when the list changed.
     */
    refreshDirtyIndicator(): void {
        if (!this.s.editorUI || !this.s.editorState) return;
        this.s.editorUI.setSaveDirty(this.computeDirty());
        const issues = this.issues.issuesFor(
            this.s.editorState.toBundle(),
            `${this.s.editorState.trackId}:${this.s.editorState.updatedAt}`,
        );
        if (this.issues.changed()) this.s.editorUI.setTrackIssues(issues);
    }

}
