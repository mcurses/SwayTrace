import { BezierNode, LayerTransition, SeamOverride, TrackRegion } from './EditorState';
import { Checkpoint } from '../race/CheckpointGenerator';

/**
 * E07.5 / fig-8 fix: chunk a centerline with per-node `layer` annotations
 * into one open-ribbon polygon per contiguous layer run. When ANY node is
 * non-zero-layer, ALL runs (including layer 0) are emitted as chunks so
 * the caller can install them via Track.setExtraRegions and skip the
 * legacy single-closed-loop primary bounds (which breaks on self-crossing
 * centerlines like a figure-8).
 *
 * Wrap-around handling: if the first and last runs share a layer, they
 * merge into one (covering the seam at array index 0).
 */

export interface ChunkInput {
    centerPath: BezierNode[];
    samples: { x: number; y: number; t: number; sFrac: number }[];
    defaultWidth: number;
    widthProfile: number[]; // per-sample width multipliers
    seamOverrides?: SeamOverride[]; // E07.6 — per-seam kind/launchZVelocity
    /**
     * P018 — sFrac values at each centerPath node (arc-length fractions
     * of the closed loop). When provided, the chunker uses arc-length-
     * aware sample-to-node mapping so the layer assignment matches the
     * actual centerline geometry. EditorPath.getNodeArcLengthFractions
     * returns this. When omitted, falls back to uniform `floor(sFrac * N)`
     * (correct only for linearly-sampled centerlines).
     */
    nodeArcLengthFractions?: number[];
}

export interface SampleAnnotation {
    /** The layer this sample was assigned by the chunker. */
    layer: number;
    /**
     * E12.1 — true iff samples[i].xy is geometrically inside at least one
     * chunk whose layer differs from this sample's layer. Used by the
     * runtime to distinguish "approaching the under-bridge area" (current
     * lower-layer samples ahead) from "approaching the ramp" (higher-layer
     * samples ahead) so the bridge alpha fade triggers only for the
     * under-pass case.
     */
    bridgeOver: boolean;
}

export interface ChunkResult {
    /**
     * One ribbon region per contiguous layer run. When the centerline has
     * NO non-zero-layer nodes, this is empty (caller falls back to the
     * legacy primary bounds). When the centerline has any layered nodes,
     * this contains EVERY region including layer 0 — caller should clear
     * the legacy primary bounds and use these exclusively.
     */
    extraRegions: TrackRegion[];
    /** True iff the chunker emitted regions (and therefore primary bounds should be skipped). */
    chunked: boolean;
    /** Auto-derived layer-change seam transitions, in editor-units polygon. */
    autoTransitions: LayerTransition[];
    /** E12.1 — one annotation per input sample (same length as input.samples). */
    sampleAnnotations: SampleAnnotation[];
}

// pointInPolygon moved to src/utils/GeometryUtils — one source of truth
// for the editor + runtime point-in-polygon test. Old local copy
// removed; alias the import name to keep the call sites readable.
import { pointInPolygon as pointInPolygonChunker } from '../utils/GeometryUtils';

function sampleToNodeIndex(sFrac: number, nodeCount: number, nodeFracs?: number[]): number {
    if (nodeFracs && nodeFracs.length === nodeCount) {
        // Arc-length-aware: find the largest i where nodeFracs[i] <= sFrac.
        // nodeFracs[0] is always 0 (start of loop).
        for (let i = nodeCount - 1; i >= 0; i--) {
            if (nodeFracs[i] <= sFrac) return i;
        }
        return 0;
    }
    // Fallback: uniform — only correct when samples are linearly distributed.
    const segmentFrac = sFrac * nodeCount;
    return Math.min(nodeCount - 1, Math.floor(segmentFrac));
}

function sampleLayers(
    centerPath: BezierNode[],
    samples: { sFrac: number }[],
    nodeFracs?: number[],
): number[] {
    return samples.map(s => centerPath[sampleToNodeIndex(s.sFrac, centerPath.length, nodeFracs)]?.layer ?? 0);
}

/**
 * Open polyline → single closed ribbon polygon (outer offsets forward +
 * inner offsets reversed). Non-wrapping indices at the endpoints, so the
 * ribbon has flat caps at the start and end of the segment.
 */
function generateOpenRibbon(
    points: { x: number; y: number }[],
    halfWidth: number,
    perPointScale: number[],
): { closed: number[][]; outer: number[][]; inner: number[][] } {
    const outer: number[][] = [];
    const inner: number[][] = [];

    for (let i = 0; i < points.length; i++) {
        const p = points[i];
        const w = halfWidth * (perPointScale[i] ?? 1);
        const prev = points[Math.max(0, i - 1)];
        const next = points[Math.min(points.length - 1, i + 1)];

        let tx = next.x - prev.x;
        let ty = next.y - prev.y;
        const tLen = Math.hypot(tx, ty);
        if (tLen > 0) {
            tx /= tLen;
            ty /= tLen;
        }
        outer.push([p.x + -ty * w, p.y + tx * w]);
        inner.push([p.x + ty * w, p.y + -tx * w]);
    }
    // Build the closed ribbon ring with a *copy* of inner reversed —
    // `inner.reverse()` mutates in place, which would leave the returned
    // `inner` polyline in backward order and silently invert collision
    // normals for any consumer that walks it forward.
    const innerReversed = inner.slice().reverse();
    return { closed: [...outer, ...innerReversed], outer, inner };
}

/**
 * Closed-loop variant of generateOpenRibbon — for the single-full-loop
 * case where the run covers the entire (closed) centerline. Tangents at
 * EVERY index use wrap-around neighbours so the offset is continuous
 * across the seam. The returned `outer` and `inner` polylines have the
 * first point appended at the end so consumers that walk forward
 * `wall[i] → wall[i+1]` naturally cover the closing edge too (P017).
 */
function generateClosedRibbon(
    points: { x: number; y: number }[],
    halfWidth: number,
    perPointScale: number[],
): { closed: number[][]; outer: number[][]; inner: number[][] } {
    const n = points.length;
    const outer: number[][] = [];
    const inner: number[][] = [];
    for (let i = 0; i < n; i++) {
        const p = points[i];
        const w = halfWidth * (perPointScale[i] ?? 1);
        const prev = points[(i - 1 + n) % n];
        const next = points[(i + 1) % n];
        let tx = next.x - prev.x;
        let ty = next.y - prev.y;
        const tLen = Math.hypot(tx, ty);
        if (tLen > 0) {
            tx /= tLen;
            ty /= tLen;
        }
        outer.push([p.x + -ty * w, p.y + tx * w]);
        inner.push([p.x + ty * w, p.y + -tx * w]);
    }
    // Append the first point of each to close the polyline — collision
    // walks `wall[i] → wall[i+1]` for i in [0, len-1), so this gives us
    // the wrap edge for free.
    const outerClosed = [...outer, outer[0]];
    const innerClosed = [...inner, inner[0]];
    const innerReversed = inner.slice().reverse();
    return { closed: [...outer, ...innerReversed], outer: outerClosed, inner: innerClosed };
}

/**
 * Generate checkpoints by walking the centerline samples and emitting a
 * perpendicular segment of length 2*halfWidth at every `stride`-th sample.
 * Used for chunked tracks where the legacy outer/inner-ring DTW algorithm
 * can't pair ribbons. Coordinates are in the same space as `samples`
 * (editor units — caller is responsible for scaling to world units).
 */
export function generateCheckpointsFromCenterline(
    samples: { x: number; y: number }[],
    halfWidth: number,
    perSampleWidth: number[],
    stride: number,
): Checkpoint[] {
    const N = samples.length;
    if (N < 3) return [];
    const checkpoints: Checkpoint[] = [];
    let id = 0;
    for (let i = 0; i < N; i += stride) {
        const p = samples[i];
        const prev = samples[(i - 1 + N) % N];
        const next = samples[(i + 1) % N];
        let tx = next.x - prev.x;
        let ty = next.y - prev.y;
        const tLen = Math.hypot(tx, ty);
        if (tLen === 0) continue;
        tx /= tLen;
        ty /= tLen;
        const w = halfWidth * (perSampleWidth[i] ?? 1);
        const nx = -ty;
        const ny = tx;
        checkpoints.push({
            id,
            a: { x: p.x + nx * w, y: p.y + ny * w },
            b: { x: p.x - nx * w, y: p.y - ny * w },
            isStart: id === 0,
        });
        id++;
    }
    return checkpoints;
}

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
    const nx = -ty;
    const ny = tx;
    return [
        [point.x - tx * seamDepth + nx * halfWidth, point.y - ty * seamDepth + ny * halfWidth],
        [point.x + tx * seamDepth + nx * halfWidth, point.y + ty * seamDepth + ny * halfWidth],
        [point.x + tx * seamDepth - nx * halfWidth, point.y + ty * seamDepth - ny * halfWidth],
        [point.x - tx * seamDepth - nx * halfWidth, point.y - ty * seamDepth - ny * halfWidth],
    ];
}

interface Run {
    layer: number;
    indices: number[]; // sample indices in path order (handles wrap)
}

/**
 * Split the per-sample layer array into contiguous runs. The centerline
 * is a closed loop, so the first and last runs are merged if they share
 * a layer (wrap-around).
 */
function buildRuns(perSampleLayer: number[]): Run[] {
    const N = perSampleLayer.length;
    if (N === 0) return [];

    const runs: Run[] = [];
    let cur: Run = { layer: perSampleLayer[0], indices: [0] };
    for (let i = 1; i < N; i++) {
        if (perSampleLayer[i] === cur.layer) {
            cur.indices.push(i);
        } else {
            runs.push(cur);
            cur = { layer: perSampleLayer[i], indices: [i] };
        }
    }
    runs.push(cur);

    // Wrap merge: if first and last runs share a layer and we have ≥2 runs,
    // prepend the last run's samples to the first (so the chunk crosses
    // the wrap seamlessly).
    if (runs.length >= 2 && runs[0].layer === runs[runs.length - 1].layer) {
        const last = runs.pop()!;
        runs[0].indices = [...last.indices, ...runs[0].indices];
    }
    return runs;
}

export function chunkByLayer(input: ChunkInput): ChunkResult {
    const { centerPath, samples, defaultWidth, widthProfile, seamOverrides = [], nodeArcLengthFractions } = input;
    const overrideByNode = new Map<string, SeamOverride>();
    for (const o of seamOverrides) overrideByNode.set(o.nodeId, o);

    if (centerPath.length < 2 || samples.length < 2) {
        const trivialAnnotations: SampleAnnotation[] = samples.map(() => ({ layer: 0, bridgeOver: false }));
        return { extraRegions: [], chunked: false, autoTransitions: [], sampleAnnotations: trivialAnnotations };
    }

    const halfWidth = defaultWidth / 2;
    const perSampleLayer = sampleLayers(centerPath, samples, nodeArcLengthFractions);

    // P017 — always chunk, even for flat (no layered nodes) tracks. The
    // legacy single-loop BoundsGenerator path mangles self-crossing closed
    // loops via sanitizeRing (same root cause as P008). Emitting one
    // layer-0 ribbon through the chunker pipeline gives us the open-
    // polyline collision walls which handle self-crossings correctly.
    const runs = buildRuns(perSampleLayer);

    // Extend each chunk by `overlap` samples at each end so adjacent
    // ribbons overlap at seams instead of leaving cap-to-cap gaps. The
    // overlap also pushes each chunk's flat end-cap *inside* the next
    // chunk's region — when the renderer paints higher layers on top of
    // lower ones, the bridge ribbons cover the layer-0 caps and the
    // visible result is one continuous track surface.
    //
    // SKIP overlap for a single full-loop run (flat track): that case
    // wants a closed ribbon, not duplicated wrap samples.
    const N = perSampleLayer.length;
    const isSingleFullLoop = runs.length === 1 && runs[0].indices.length === N;
    if (!isSingleFullLoop) {
        // E39.2 — overlap is now measured in WORLD DISTANCE, not sample
        // count. Old behaviour was `overlap = 2` samples — fine on coarse
        // tracks (sampleSpacing ≈ 50 units → 100 units of overlap covers
        // the ramp's seamDepthBaseline = halfWidth * 0.8 = 40 easily), but
        // on dense tracks (sampleSpacing ≈ 10 units → 20 units of overlap)
        // the chunk's lit-canvas mask ends BEFORE the ramp polygon's near
        // edge, leaving a dark stripe at the ramp foot (Bug A "BLUE" in
        // E38/E39). The fix: scale overlap by sample density so the chunk
        // always reaches the worst-case ramp seam depth (seamDepthBaseline,
        // which equals the maximum possible seamDepth at fraction=1.0).
        let totalDist = 0;
        for (let i = 1; i < samples.length; i++) {
            totalDist += Math.hypot(samples[i].x - samples[i - 1].x, samples[i].y - samples[i - 1].y);
        }
        const avgSampleSpacing = samples.length > 1 ? totalDist / (samples.length - 1) : 1;
        const seamDepthBaseline = halfWidth * 0.8;
        const overlap = Math.max(2, Math.ceil(seamDepthBaseline / avgSampleSpacing));
        const wrapIdx = (i: number) => ((i % N) + N) % N;
        for (const run of runs) {
            const first = run.indices[0];
            const last = run.indices[run.indices.length - 1];
            const before: number[] = [];
            for (let k = overlap; k >= 1; k--) before.push(wrapIdx(first - k));
            const after: number[] = [];
            for (let k = 1; k <= overlap; k++) after.push(wrapIdx(last + k));
            run.indices = [...before, ...run.indices, ...after];
        }
    }

    const extraRegions: TrackRegion[] = [];
    runs.forEach((run, idx) => {
        if (run.indices.length < 2) {
            // Degenerate single-sample chunk — can't form a ribbon.
            // Skip; the caller will see a missing layer and that's a useful
            // signal that the author needs more nodes in that stretch.
            return;
        }
        const slice = run.indices.map(i => samples[i]);
        const widthSlice = run.indices.map(i => widthProfile[i] ?? 1);
        const ribbon = isSingleFullLoop
            ? generateClosedRibbon(slice, halfWidth, widthSlice)
            : generateOpenRibbon(slice, halfWidth, widthSlice);
        extraRegions.push({
            id: `auto_region_L${run.layer}_${idx}`,
            layer: run.layer,
            boundaries: [ribbon.closed],
            strokes: [ribbon.outer, ribbon.inner],
        });
    });

    // E14.3 — per-chunk bridgeOver: true iff the chunk's polygon contains
    // at least one centerline sample of a DIFFERENT layer. Stable per-XY
    // predicate for the runtime fade gate (replaces per-XY tangent compare).
    for (const region of extraRegions) {
        let bridgeOver = false;
        for (let i = 0; i < samples.length && !bridgeOver; i++) {
            if (perSampleLayer[i] === region.layer) continue;
            const s = samples[i];
            for (const ring of region.boundaries) {
                if (pointInPolygonChunker(s.x, s.y, ring)) {
                    bridgeOver = true;
                    break;
                }
            }
        }
        region.bridgeOver = bridgeOver;
    }

    // Seam transitions at every layer change (still walks the linear sample
    // array; wrap seams between samples[N-1] → samples[0] are intentionally
    // ignored — the chunker merges those runs above).
    const autoTransitions: LayerTransition[] = [];
    // E40.2 — `rampLength` (world units) is the seam polygon's total
    // length along the centerline tangent (= 2 * seamDepth in the old
    // form). Default = `halfWidth * 0.8` matches the previous
    // `rampLengthFraction = 0.5` default exactly (old seamDepth =
    // halfWidth * 0.8 * 0.5 = halfWidth * 0.4 → polygon length =
    // 2 * 0.4 * halfWidth = halfWidth * 0.8). Legacy bundles are
    // migrated in EditorState.fromBundle using `rampLength =
    // halfWidth * 1.6 * rampLengthFraction`.
    const defaultRampLength = halfWidth * 0.8;
    for (let i = 1; i < perSampleLayer.length; i++) {
        const prevLayer = perSampleLayer[i - 1];
        const curLayer = perSampleLayer[i];
        if (prevLayer === curLayer) continue;

        const samplePoint = samples[i];
        const tangentPrev = samples[Math.max(0, i - 1)];
        const tangentNext = samples[Math.min(samples.length - 1, i + 1)];

        const seamNodeIdx = sampleToNodeIndex(samples[i].sFrac, centerPath.length, nodeArcLengthFractions);
        const seamNodeId = centerPath[seamNodeIdx]?.id ?? '';
        const override = overrideByNode.get(seamNodeId);
        // Prefer the new world-distance field; fall back to the
        // fraction form for callers that bypass fromBundle (existing
        // unit tests). Same formula as the bundle migrator:
        // rampLength = halfWidth * 1.6 * fraction.
        const rampLength = override?.rampLength
            ?? (override?.rampLengthFraction !== undefined ? halfWidth * 1.6 * override.rampLengthFraction : defaultRampLength);
        const seamDepth = rampLength / 2;
        const polygon = buildSeamPolygon(samplePoint, tangentPrev, tangentNext, halfWidth, seamDepth);

        // E18.4 — how far the per-canvas carve must reach past the seam
        // to subsume the chunker's 2-sample ribbon overlap. Track applies
        // this asymmetrically (extend into the *other* layer's side
        // only) so the visible warp stays inside the gameplay polygon.
        const sx0 = samples[Math.max(0, i - 1)];
        const sx1 = samples[Math.min(samples.length - 1, i + 1)];
        const sampleSpacing = Math.hypot(sx1.x - sx0.x, sx1.y - sx0.y) * 0.5;
        const renderExtension = sampleSpacing * 2.2;

        autoTransitions.push({
            id: `auto_seam_${i}_${prevLayer}_to_${curLayer}`,
            polygon,
            renderExtension,
            fromLayer: prevLayer,
            toLayer: curLayer,
            // E18.3 — every transition is a ramp now. `kind` is kept on
            // the type for one release so existing bundle data round-
            // trips; the runtime ignores it.
            kind: override?.kind ?? 'ramp',
            launchZVelocity: override?.launchZVelocity ?? 0,
        });
    }

    // E12.1 — per-sample annotations. bridgeOver tests each sample's XY
    // against every chunk polygon of a DIFFERENT layer. Computed once at
    // chunker run-time (track load / editor change), then queried per-
    // frame via Track.lookAheadLayer.
    const sampleAnnotations: SampleAnnotation[] = samples.map((s, i) => {
        const myLayer = perSampleLayer[i];
        let bridgeOver = false;
        for (const region of extraRegions) {
            if (region.layer === myLayer) continue;
            for (const ring of region.boundaries) {
                if (pointInPolygonChunker(s.x, s.y, ring)) {
                    bridgeOver = true;
                    break;
                }
            }
            if (bridgeOver) break;
        }
        return { layer: myLayer, bridgeOver };
    });

    return { extraRegions, chunked: true, autoTransitions, sampleAnnotations };
}
