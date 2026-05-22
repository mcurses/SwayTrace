import { EditorState, BezierNode, TrackDecoration } from './EditorState';

export interface BridgeWizardOptions {
    targetLayer: number;
    kind: 'portal' | 'ramp';
    launchZVelocity?: number;
    addRails?: boolean;
    railSprite?: string;
    railSpacing?: number; // editor units between rail stamps
}

/**
 * 10.1 — promote a multi-selection to a bridge stretch.
 *
 *  - sets every selected node's `layer` to `opts.targetLayer`
 *  - marks the seam boundary nodes (where the run's first/last neighbour
 *    in the centerline order is on a *different* layer) with the chosen
 *    kind / launchZVelocity via the existing SeamOverride mechanism
 *  - optionally stamps rail decorations spaced along the bridge centerline
 *
 * Works on disjoint selections — each contiguous run becomes its own bridge.
 *
 * Pure-ish: mutates `state` and returns the new decoration ids it added so
 * the caller can hook undo / selection / etc. cleanly.
 */
export function applyBridgeWizard(
    state: EditorState,
    selectedNodeIds: Set<string>,
    opts: BridgeWizardOptions,
): { runs: string[][]; newDecorationIds: string[] } {
    const indexById = new Map<string, number>();
    state.centerPath.forEach((n, i) => indexById.set(n.id, i));
    const selectedIdxs = [...selectedNodeIds]
        .map(id => indexById.get(id))
        .filter((i): i is number => i !== undefined)
        .sort((a, b) => a - b);

    // Group selected indices into contiguous runs along the centerline.
    const runs: number[][] = [];
    let cur: number[] = [];
    for (const idx of selectedIdxs) {
        if (cur.length === 0 || idx === cur[cur.length - 1] + 1) {
            cur.push(idx);
        } else {
            runs.push(cur);
            cur = [idx];
        }
    }
    if (cur.length) runs.push(cur);

    // Apply layer to every selected node.
    for (const id of selectedNodeIds) state.setNodeLayer(id, opts.targetLayer);

    // Mark first + last node of each run as a seam — they're the transition
    // boundaries. The chunker (E07.5) auto-emits transitions at every layer
    // change in the centerline; SeamOverride just patches the kind / launch.
    for (const run of runs) {
        const firstId = state.centerPath[run[0]]?.id;
        const lastId = state.centerPath[run[run.length - 1]]?.id;
        const patch = { kind: opts.kind, launchZVelocity: opts.launchZVelocity ?? 0 };
        if (firstId) state.setSeamOverride(firstId, patch);
        if (lastId && lastId !== firstId) state.setSeamOverride(lastId, patch);
    }

    const newDecorationIds: string[] = [];
    if (opts.addRails) {
        const sprite = opts.railSprite ?? 'assets/decor/palm.svg';
        const spacing = opts.railSpacing ?? 40;
        for (const run of runs) {
            const ids = stampRailsAlongRun(state, run, sprite, spacing, opts.targetLayer + 1);
            newDecorationIds.push(...ids);
        }
    }

    state.markDirty();
    return { runs: runs.map(r => r.map(i => state.centerPath[i].id)), newDecorationIds };
}

function stampRailsAlongRun(
    state: EditorState,
    run: number[],
    sprite: string,
    spacing: number,
    aboveLayer: number,
): string[] {
    const nodes = run.map(i => state.centerPath[i]).filter(Boolean) as BezierNode[];
    if (nodes.length < 2) return [];
    const added: string[] = [];
    // Walk pairwise along the run and place rails on BOTH sides (offset by
    // halfWidth + small margin) at `spacing` intervals.
    const halfWidth = state.defaultWidth / 2;
    const railOffset = halfWidth + 8;
    let distanceSinceLast = spacing; // place one at the start
    for (let i = 0; i < nodes.length - 1; i++) {
        const a = nodes[i];
        const b = nodes[i + 1];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const segLen = Math.hypot(dx, dy);
        if (segLen === 0) continue;
        const ux = dx / segLen;
        const uy = dy / segLen;
        // Perpendicular (left + right).
        const lx = -uy, ly = ux;
        let t = 0;
        while (t < segLen) {
            if (distanceSinceLast >= spacing) {
                const px = a.x + ux * t;
                const py = a.y + uy * t;
                for (const side of [+1, -1]) {
                    const id = `auto_rail_${Math.random().toString(36).slice(2, 8)}`;
                    const decoration: TrackDecoration = {
                        id,
                        sprite,
                        x: px + lx * railOffset * side,
                        y: py + ly * railOffset * side,
                        scale: 0.4,
                        rotation: 0,
                        aboveLayer,
                    };
                    state.addDecoration(decoration);
                    added.push(id);
                }
                distanceSinceLast = 0;
            }
            t += spacing;
            distanceSinceLast += spacing;
        }
    }
    return added;
}
