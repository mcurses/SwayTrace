/**
 * Linear undo/redo stack with time-based coalescing. Generic over the
 * snapshot shape — the caller (EditorManager) decides what to serialise.
 *
 * Pattern: push() each time the user finishes a discrete edit. Two pushes
 * within `coalesceMs` (default 500) and tagged with the same `kind`
 * replace the older one — so a drag emits one history entry, not 60.
 */
export class EditorHistory<S> {
    private undoStack: { snapshot: S; kind: string; t: number }[] = [];
    private redoStack: { snapshot: S; kind: string; t: number }[] = [];
    private readonly cap: number;
    private readonly coalesceMs: number;
    private current: { snapshot: S; kind: string; t: number } | null = null;

    constructor(initialSnapshot: S, opts?: { cap?: number; coalesceMs?: number }) {
        this.cap = opts?.cap ?? 100;
        this.coalesceMs = opts?.coalesceMs ?? 500;
        this.current = { snapshot: initialSnapshot, kind: '__init__', t: 0 };
    }

    push(snapshot: S, kind: string, now: number = Date.now()): void {
        if (this.current) {
            const sameKind = this.current.kind === kind;
            const recent = now - this.current.t <= this.coalesceMs;
            if (sameKind && recent) {
                // Replace the current frame; don't grow the stack.
                this.current = { snapshot, kind, t: now };
                this.redoStack = [];
                return;
            }
            // Commit the current snapshot to the undo stack, then move on.
            this.undoStack.push(this.current);
            if (this.undoStack.length > this.cap) this.undoStack.shift();
        }
        this.current = { snapshot, kind, t: now };
        this.redoStack = [];
    }

    undo(): S | null {
        if (this.undoStack.length === 0) return null;
        const prev = this.undoStack.pop()!;
        if (this.current) this.redoStack.push(this.current);
        this.current = prev;
        return prev.snapshot;
    }

    redo(): S | null {
        if (this.redoStack.length === 0) return null;
        const next = this.redoStack.pop()!;
        if (this.current) this.undoStack.push(this.current);
        this.current = next;
        return next.snapshot;
    }

    canUndo(): boolean {
        return this.undoStack.length > 0;
    }

    canRedo(): boolean {
        return this.redoStack.length > 0;
    }

    /** Reset the history to a single baseline snapshot — e.g. after a load. */
    reset(snapshot: S): void {
        this.undoStack = [];
        this.redoStack = [];
        this.current = { snapshot, kind: '__reset__', t: Date.now() };
    }

    /** Test-only — inspect the stack depths. */
    sizes(): { undo: number; redo: number } {
        return { undo: this.undoStack.length, redo: this.redoStack.length };
    }
}
