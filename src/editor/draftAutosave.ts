import type { TrackBundle } from './EditorState';
import { clearDraft, DraftStorage, writeDraft } from './editorDraft';

/** E63.5 — a draft is written at most this often. */
export const DRAFT_INTERVAL_MS = 5000;

export interface DraftScheduler {
    setInterval(fn: () => void, ms: number): number;
    clearInterval(handle: number): void;
}

export interface DraftAutosaveDeps {
    store: DraftStorage;
    /** Cheap: the track's last-change stamp. The bundle is only built after it moved. */
    getUpdatedAt(): number | null;
    getBundle(): TrackBundle | null;
    isDirty(): boolean;
    /** False for an untouched empty track that was never stored: nothing to keep. */
    worthKeeping(bundle: TrackBundle): boolean;
    /** True while a restore question is open: the stored draft must not be overwritten yet. */
    isPaused(): boolean;
    /** A write failed; called at most once per editor session. */
    onFailure(): void;
    now(): number;
    scheduler: DraftScheduler;
}

/**
 * Writes the editor's unsaved track to the draft slot on a timer started when
 * the editor opens and stopped when it closes. Nothing runs per frame; a tick
 * does nothing unless the track changed since the last write.
 */
export class DraftAutosave {
    private handle: number | null = null;
    private lastWrittenAt: number | null = null;
    private failureReported = false;

    constructor(private readonly deps: DraftAutosaveDeps) {}

    start(): void {
        if (this.handle !== null) return;
        this.handle = this.deps.scheduler.setInterval(() => this.tick(), DRAFT_INTERVAL_MS);
    }

    stop(): void {
        if (this.handle === null) return;
        this.deps.scheduler.clearInterval(this.handle);
        this.handle = null;
    }

    /** A new editor session: one failure notice is allowed again. */
    resetSession(): void {
        this.failureReported = false;
        this.lastWrittenAt = null;
    }

    /** Write now if there is something new to keep (only while running). */
    flush(): void {
        if (this.handle === null) return;
        this.tick();
    }

    clear(): void {
        clearDraft(this.deps.store);
        this.lastWrittenAt = null;
    }

    tick(): void {
        try {
            if (this.deps.isPaused() || !this.deps.isDirty()) return;
            const updatedAt = this.deps.getUpdatedAt();
            if (updatedAt === null || updatedAt === this.lastWrittenAt) return;
            const bundle = this.deps.getBundle();
            if (!bundle || !this.deps.worthKeeping(bundle)) return;
            if (writeDraft(this.deps.store, bundle, this.deps.now())) {
                this.lastWrittenAt = updatedAt;
            } else {
                this.reportFailureOnce();
            }
        } catch {
            // A failing autosave must never block editing.
            this.reportFailureOnce();
        }
    }

    private reportFailureOnce(): void {
        if (this.failureReported) return;
        this.failureReported = true;
        try { this.deps.onFailure(); } catch { /* toast is best effort */ }
    }
}
