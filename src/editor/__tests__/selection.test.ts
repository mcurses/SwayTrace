import { describe, expect, it } from '@jest/globals';
import { nodesInRect, toggleSelection } from '../selection';
import { BezierNode } from '../EditorState';

function n(id: string, x: number, y: number): BezierNode {
    return { id, x, y, type: 'corner', layer: 0 };
}

describe('nodesInRect', () => {
    const nodes = [n('a', 10, 10), n('b', 50, 50), n('c', 90, 90), n('d', -10, 10)];

    it('returns ids whose centre falls inside the rect', () => {
        expect(nodesInRect(nodes, { x0: 0, y0: 0, x1: 60, y1: 60 }).sort()).toEqual(['a', 'b']);
    });

    it('normalises rects with negative width/height (drag-from-right-to-left)', () => {
        const a = nodesInRect(nodes, { x0: 60, y0: 60, x1: 0, y1: 0 }).sort();
        const b = nodesInRect(nodes, { x0: 0, y0: 0, x1: 60, y1: 60 }).sort();
        expect(a).toEqual(b);
    });

    it('returns empty when no nodes inside', () => {
        expect(nodesInRect(nodes, { x0: 200, y0: 200, x1: 300, y1: 300 })).toEqual([]);
    });
});

describe('toggleSelection', () => {
    it('adds when missing', () => {
        const r = toggleSelection(new Set(['a']), 'b');
        expect([...r].sort()).toEqual(['a', 'b']);
    });

    it('removes when present', () => {
        const r = toggleSelection(new Set(['a', 'b']), 'b');
        expect([...r]).toEqual(['a']);
    });

    it('returns a new set (does not mutate input)', () => {
        const input = new Set(['a']);
        toggleSelection(input, 'b');
        expect([...input]).toEqual(['a']);
    });
});
