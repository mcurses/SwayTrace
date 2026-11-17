import { EditorState, BezierNode, TrackDecoration } from './EditorState';

export interface BridgeWizardOptions {
    targetLayer: number;
    kind: 'portal' | 'ramp';
    launchZVelocity?: number;
    addRails?: boolean;
    railSprite?: string;
    railSpacing?: number; // editor units between rail stamps
}

export const BRIDGE_MIN_LAYER = 1;
export const BRIDGE_MAX_LAYER = 5;
export const BRIDGE_MAX_LAUNCH = 2000;

export type BridgeWizardInput =
    | { ok: true; targetLayer: number; launchZVelocity: number }
    | { ok: false; error: string };

/**
 * Check what was typed into the bridge wizard before it reaches the track.
 * An empty or non-numeric layer used to be written to the nodes as NaN.
 */
export function parseBridgeWizardInput(layerRaw: string, launchRaw: string): BridgeWizardInput {
    const layerText = layerRaw.trim();
    const layer = Number(layerText);
    if (layerText === '' || !Number.isInteger(layer) || layer < BRIDGE_MIN_LAYER || layer > BRIDGE_MAX_LAYER) {
        return { ok: false, error: `Target layer must be a whole number from ${BRIDGE_MIN_LAYER} to ${BRIDGE_MAX_LAYER}.` };
    }
    const launchText = launchRaw.trim();
    const launch = launchText === '' ? 0 : Number(launchText);
    if (!Number.isFinite(launch) || launch < 0 || launch > BRIDGE_MAX_LAUNCH) {
        return { ok: false, error: `Launch Z velocity must be a number from 0 to ${BRIDGE_MAX_LAUNCH}.` };
    }
    return { ok: true, targetLayer: layer, launchZVelocity: launch };
}

export type BridgeOptionsResult =
    | { ok: true; options: BridgeWizardOptions }
    | { ok: false; error: string };

/** E63.7 — what the wizard dialog sends on "Build bridge": the checked input as wizard options. */
export function buildBridgeOptions(
    layerRaw: string,
    launchRaw: string,
    kind: 'portal' | 'ramp',
    addRails: boolean,
): BridgeOptionsResult {
    const parsed = parseBridgeWizardInput(layerRaw, launchRaw);
    if ('error' in parsed) return { ok: false, error: parsed.error };
    return {
        ok: true,
        options: { targetLayer: parsed.targetLayer, kind, launchZVelocity: parsed.launchZVelocity, addRails },
    };
}

export type BridgeWizardGate = { open: true } | { open: false; message: string };

/** The wizard acts on selected nodes; with fewer than two it says what to select instead of opening. */
export function bridgeWizardGate(selectedCount: number): BridgeWizardGate {
    if (selectedCount >= 2) return { open: true };
    return { open: false, message: 'Bridge wizard: select 2+ points first (drag a marquee with the Select tool, or Cmd+A).' };
}

/** The layer the wizard suggests: one above the highest used, within range. */
export function defaultBridgeTargetLayer(usedLayers: number[]): number {
    const highest = usedLayers.length ? Math.max(...usedLayers) : 0;
    const next = (Number.isFinite(highest) ? highest : 0) + 1;
    return Math.min(BRIDGE_MAX_LAYER, Math.max(BRIDGE_MIN_LAYER, next));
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
