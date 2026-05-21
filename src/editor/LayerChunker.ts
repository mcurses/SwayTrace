import { BezierNode, LayerTransition, SeamOverride, TrackRegion } from './EditorState';

/**
 * E07.5: chunk a centerline with per-node `layer` annotations into one
 * ribbon polygon per contiguous layer run. Layer 0 stays as the full
 * closed loop (the existing primary bounds); non-zero layers become
 * open-ribbon polygons covering only their stretch.
 *
 * Also derives layer-change seam transitions (small polygons spanning
 * the centerline at the seam) so the runtime swaps `car.layer` when
 * crossed.
 */

export interface ChunkInput {
    centerPath: BezierNode[];
    samples: { x: number; y: number; t: number; sFrac: number }[];
    defaultWidth: number;
    widthProfile: number[]; // per-sample width multipliers
    seamOverrides?: SeamOverride[]; // E07.6 — per-seam kind/launchZVelocity
}

export interface ChunkResult {
    /** Non-layer-0 regions derived from the centerline chunks. */
    extraRegions: TrackRegion[];
    /** Auto-derived layer-change seam transitions, in editor-units polygon. */
    autoTransitions: LayerTransition[];
}

/**
 * Given a sample index, find which node it falls "between" in the
 * centerPath. Returns the node index (the segment starts at node[i]
 * and ends at node[i+1]).
 */
function sampleToNodeIndex(sFrac: number, nodeCount: number): number {
    const segmentFrac = sFrac * nodeCount;
    return Math.min(nodeCount - 1, Math.floor(segmentFrac));
}

/**
 * Assign a layer to each sample by looking up its parent node's layer.
 */
function sampleLayers(
    centerPath: BezierNode[],
    samples: { sFrac: number }[],
): number[] {
    return samples.map(s => centerPath[sampleToNodeIndex(s.sFrac, centerPath.length)]?.layer ?? 0);
}

/**
 * For an open polyline of centerline points + a width per point, generate
 * a single closed polygon (outer offsets forward + inner offsets reversed)
 * that fills the ribbon along the path. Non-wrapping indices at endpoints.
 */
function generateOpenRibbon(
    points: { x: number; y: number }[],
    halfWidth: number,
    perPointScale: number[],
): number[][] {
    const outer: number[][] = [];
    const inner: number[][] = [];

    for (let i = 0; i < points.length; i++) {
        const p = points[i];
        const w = halfWidth * (perPointScale[i] ?? 1);

        // Non-wrapping prev/next for an open polyline.
        const prev = points[Math.max(0, i - 1)];
        const next = points[Math.min(points.length - 1, i + 1)];

        let tx = next.x - prev.x;
        let ty = next.y - prev.y;
        const tLen = Math.hypot(tx, ty);
        if (tLen > 0) {
            tx /= tLen;
            ty /= tLen;
        }

        // Outer normal = left of forward direction; inner = right.
        outer.push([p.x + -ty * w, p.y + tx * w]);
        inner.push([p.x + ty * w, p.y + -tx * w]);
    }

    // Close: outer forward + inner backward.
    return [...outer, ...inner.reverse()];
}

/**
 * Build a small rectangular seam polygon perpendicular to the centerline
 * at the given sample index. Width matches the track; depth is `seamDepth`
 * (in editor units) so a moving car reliably enters and exits the polygon.
 */
function buildSeamPolygon(
    point: { x: number; y: number },
    prev: { x: number; y: number },
    next: { x: number; y: number },
    halfWidth: number,
    seamDepth: number,
): number[][] {
    let tx = next.x - prev.x;
    let ty = next.y - prev.y;
    const tLen = Math.hypot(tx, ty);
    if (tLen > 0) {
        tx /= tLen;
        ty /= tLen;
    }
    // Normal (perpendicular to tangent).
    const nx = -ty;
    const ny = tx;
    // Four corners: track-width across, seam-depth along.
    return [
        [point.x - tx * seamDepth + nx * halfWidth, point.y - ty * seamDepth + ny * halfWidth],
        [point.x + tx * seamDepth + nx * halfWidth, point.y + ty * seamDepth + ny * halfWidth],
        [point.x + tx * seamDepth - nx * halfWidth, point.y + ty * seamDepth - ny * halfWidth],
        [point.x - tx * seamDepth - nx * halfWidth, point.y - ty * seamDepth - ny * halfWidth],
    ];
}

export function chunkByLayer(input: ChunkInput): ChunkResult {
    const { centerPath, samples, defaultWidth, widthProfile, seamOverrides = [] } = input;
    const overrideByNode = new Map<string, SeamOverride>();
    for (const o of seamOverrides) overrideByNode.set(o.nodeId, o);

    if (centerPath.length < 2 || samples.length < 2) {
        return { extraRegions: [], autoTransitions: [] };
    }

    const halfWidth = defaultWidth / 2;
    const perSampleLayer = sampleLayers(centerPath, samples);

    // Identify contiguous non-zero-layer runs.
    type Run = { layer: number; startIdx: number; endIdx: number };
    const runs: Run[] = [];
    let cur: Run | null = null;
    for (let i = 0; i < perSampleLayer.length; i++) {
        const L = perSampleLayer[i];
        if (L === 0) {
            if (cur) {
                runs.push(cur);
                cur = null;
            }
            continue;
        }
        if (!cur || cur.layer !== L) {
            if (cur) runs.push(cur);
            cur = { layer: L, startIdx: i, endIdx: i };
        } else {
            cur.endIdx = i;
        }
    }
    if (cur) runs.push(cur);

    const extraRegions: TrackRegion[] = runs.map((run, idx) => {
        const slice = samples.slice(run.startIdx, run.endIdx + 1);
        const widthSlice = widthProfile.slice(run.startIdx, run.endIdx + 1);
        const ribbon = generateOpenRibbon(slice, halfWidth, widthSlice);
        return {
            id: `auto_region_L${run.layer}_${idx}`,
            layer: run.layer,
            boundaries: [ribbon],
        };
    });

    // Seam transitions at every layer change.
    const autoTransitions: LayerTransition[] = [];
    const seamDepth = halfWidth * 0.4;
    for (let i = 1; i < perSampleLayer.length; i++) {
        const prevLayer = perSampleLayer[i - 1];
        const curLayer = perSampleLayer[i];
        if (prevLayer === curLayer) continue;

        const samplePoint = samples[i];
        const tangentPrev = samples[Math.max(0, i - 1)];
        const tangentNext = samples[Math.min(samples.length - 1, i + 1)];
        const polygon = buildSeamPolygon(samplePoint, tangentPrev, tangentNext, halfWidth, seamDepth);

        // Canonical seam node = the first node at the NEW layer
        const seamNodeIdx = sampleToNodeIndex(samples[i].sFrac, centerPath.length);
        const seamNodeId = centerPath[seamNodeIdx]?.id ?? '';
        const override = overrideByNode.get(seamNodeId);

        autoTransitions.push({
            id: `auto_seam_${i}_${prevLayer}_to_${curLayer}`,
            polygon,
            fromLayer: prevLayer,
            toLayer: curLayer,
            kind: override?.kind ?? 'portal',
            launchZVelocity: override?.launchZVelocity ?? 0,
        });
    }

    return { extraRegions, autoTransitions };
}
