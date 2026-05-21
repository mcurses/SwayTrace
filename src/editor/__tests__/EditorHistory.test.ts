import { describe, expect, it } from '@jest/globals';
import { EditorHistory } from '../EditorHistory';

describe('EditorHistory', () => {
    it('undo restores the previous snapshot', () => {
        const h = new EditorHistory({ v: 0 });
        h.push({ v: 1 }, 'a', 0);
        h.push({ v: 2 }, 'b', 1000);
        expect(h.undo()).toEqual({ v: 1 });
        expect(h.undo()).toEqual({ v: 0 });
        expect(h.undo()).toBeNull();
    });

    it('redo re-applies undone snapshots', () => {
        const h = new EditorHistory({ v: 0 });
        h.push({ v: 1 }, 'a', 0);
        h.push({ v: 2 }, 'b', 1000);
        h.undo();
        h.undo();
        expect(h.redo()).toEqual({ v: 1 });
        expect(h.redo()).toEqual({ v: 2 });
        expect(h.redo()).toBeNull();
    });

    it('coalesces same-kind pushes within the window', () => {
        const h = new EditorHistory({ v: 0 }, { coalesceMs: 500 });
        h.push({ v: 1 }, 'drag', 0);   // commits initial; current = {v:1}
        h.push({ v: 2 }, 'drag', 100); // same kind, within window → replaces {v:1}
        h.push({ v: 3 }, 'drag', 400); // still within window → replaces {v:2}
        // Only the baseline is in the undoStack; coalesced drag = one current.
        expect(h.sizes().undo).toBe(1);
        h.push({ v: 4 }, 'other', 5000); // different kind, commits {v:3}
        expect(h.sizes().undo).toBe(2);
        expect(h.undo()).toEqual({ v: 3 });
    });

    it('does not coalesce across different kinds', () => {
        const h = new EditorHistory({ v: 0 });
        h.push({ v: 1 }, 'a', 0);
        h.push({ v: 2 }, 'b', 100); // different kind → commit a, current=b
        h.push({ v: 3 }, 'c', 200); // commit b, current=c
        expect(h.sizes().undo).toBe(3); // baseline + a + b
        expect(h.undo()).toEqual({ v: 2 });
        expect(h.undo()).toEqual({ v: 1 });
        expect(h.undo()).toEqual({ v: 0 });
    });

    it('pushing after undo clears redo stack', () => {
        const h = new EditorHistory({ v: 0 });
        h.push({ v: 1 }, 'a', 0);
        h.push({ v: 2 }, 'b', 1000);
        h.undo();
        h.push({ v: 99 }, 'c', 2000);
        expect(h.canRedo()).toBe(false);
    });

    it('caps the undo stack', () => {
        const h = new EditorHistory({ v: 0 }, { cap: 3, coalesceMs: 0 });
        for (let i = 1; i <= 10; i++) h.push({ v: i }, `k${i}`, i * 1000);
        expect(h.sizes().undo).toBeLessThanOrEqual(3);
    });

    it('reset clears history', () => {
        const h = new EditorHistory({ v: 0 });
        h.push({ v: 1 }, 'a');
        h.push({ v: 2 }, 'b');
        h.reset({ v: 99 });
        expect(h.canUndo()).toBe(false);
        expect(h.canRedo()).toBe(false);
    });
});
