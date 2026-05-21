import { BezierNode } from './EditorState';

export interface Rect {
    x0: number;
    y0: number;
    x1: number;
    y1: number;
}

/**
 * Return the IDs of every node whose centre lies inside the (normalised)
 * marquee rect. Rects with negative width/height are normalised first so
 * the caller can pass raw drag-from/drag-to coordinates.
 */
export function nodesInRect(nodes: BezierNode[], rect: Rect): string[] {
    const xMin = Math.min(rect.x0, rect.x1);
    const xMax = Math.max(rect.x0, rect.x1);
    const yMin = Math.min(rect.y0, rect.y1);
    const yMax = Math.max(rect.y0, rect.y1);
    const out: string[] = [];
    for (const n of nodes) {
        if (n.x >= xMin && n.x <= xMax && n.y >= yMin && n.y <= yMax) {
            out.push(n.id);
        }
    }
    return out;
}

/**
 * Toggle a single id in a set, returning a *new* set. Used for shift+click.
 */
export function toggleSelection(set: Set<string>, id: string): Set<string> {
    const next = new Set(set);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return next;
}
