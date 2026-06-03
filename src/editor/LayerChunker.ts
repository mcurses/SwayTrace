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
 * E41.1 — centered-finite-difference tangent at sample `i` on a
 * closed-loop sample array. Wrap-aware: neighbours are taken via
 * modular arithmetic so the tangent at sample 0 uses samples[N-1]
 * as its predecessor.
 *
 * For arc-length-uniform samples this is the cheapest reasonable
 * tangent estimate. The returned vector is NOT pre-normalised — the
 * caller normalises if needed.
 */
function centerlineTangentAt(samples: { x: number; y: number }[], i: number): { tx: number; ty: number } {
    const N = samples.length;
    if (N < 2) return { tx: 1, ty: 0 };
    const prev = samples[((i - 1) % N + N) % N];
    const next = samples[(i + 1) % N];
    return { tx: next.x - prev.x, ty: next.y - prev.y };
}

/**
 * E41.1 — Walk along an arc-length-uniform closed sample array,
 * starting at `samples[fromIdx]`, by `deltaArc` world units (positive
 * forward, negative backward). Returns the on-centerline XY plus a
 * normalised centered-finite-difference tangent at that XY.
 *
 * Linear interpolation between the bracketing samples — good enough
 * for tracks where `sampleSpacing << seamDepth` (which is the case
 * for every real SwayTrace track, since resampleN is high).
 *
 * Used by `chunkByLayer` to compute the on-centerline seam-edge XY
 * (replacing E40's straight-line extrapolation that broke the
 * shared-vertex invariant on curves — see E41 NOTES.md).
 */
export function arcWalkFromSample(
    samples: { x: number; y: number }[],
    fromIdx: number,
    deltaArc: number,
    sampleSpacing: number,
): { x: number; y: number; tangent: { tx: number; ty: number } } {
    const N = samples.length;
    if (N < 2 || sampleSpacing <= 0) {
        const s = samples[((fromIdx % N) + N) % N] ?? samples[0];
        return { x: s.x, y: s.y, tangent: { tx: 1, ty: 0 } };
    }
    const targetIdxFloat = fromIdx + deltaArc / sampleSpacing;
    const lowerF = Math.floor(targetIdxFloat);
    const frac = targetIdxFloat - lowerF;
    const loIdx = ((lowerF % N) + N) % N;
    const hiIdx = ((lowerF + 1) % N + N) % N;
    const lo = samples[loIdx];
    const hi = samples[hiIdx];
    const x = lo.x + (hi.x - lo.x) * frac;
    const y = lo.y + (hi.y - lo.y) * frac;
    // Tangent at the bracketing samples, linearly interpolated.
    const tLo = centerlineTangentAt(samples, loIdx);
    const tHi = centerlineTangentAt(samples, hiIdx);
    const tx = tLo.tx + (tHi.tx - tLo.tx) * frac;
    const ty = tLo.ty + (tHi.ty - tLo.ty) * frac;
    const tLen = Math.hypot(tx, ty) || 1;
    return { x, y, tangent: { tx: tx / tLen, ty: ty / tLen } };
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
    startTangent?: { tx: number; ty: number },
    endTangent?: { tx: number; ty: number },
): { closed: number[][]; outer: number[][]; inner: number[][] } {
    const outer: number[][] = [];
    const inner: number[][] = [];

    for (let i = 0; i < points.length; i++) {
        const p = points[i];
        const w = halfWidth * (perPointScale[i] ?? 1);
        let tx: number;
        let ty: number;
        // E41.3 — at the FIRST or LAST point the caller may pass an
        // explicit tangent so the ribbon's offset normal at the seam-
        // edge matches the ramp polygon's normal at the same XY.
        // Without overrides the tangent is centered-finite-difference;
        // at endpoints the clamped neighbour degenerates to backward /
        // forward difference (= old behaviour preserved).
        if (i === 0 && startTangent) {
            tx = startTangent.tx;
            ty = startTangent.ty;
        } else if (i === points.length - 1 && endTangent) {
            tx = endTangent.tx;
            ty = endTangent.ty;
        } else {
            const prev = points[Math.max(0, i - 1)];
            const next = points[Math.min(points.length - 1, i + 1)];
            tx = next.x - prev.x;
            ty = next.y - prev.y;
        }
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

/**
 * E41.2 — build a 4-vertex parallelogram ramp polygon with the LOW
 * and HIGH ends potentially using DIFFERENT tangent-derived normals.
 * Replaces the old `buildSeamPolygon` that used a single tangent
 * (which broke on curves — see E41 NOTES.md).
 *
 * Vertex order matches buildSeamPolygon (v0/v3 = lo-side, v1/v2 =
 * hi-side) so every downstream consumer (RampRenderer, RampTrailGL,
 * LayerTransitionController, ramp warp shader) keeps working
 * unchanged.
 *
 *     v0 = loXY + normal(loTangent) * halfWidth
 *     v1 = hiXY + normal(hiTangent) * halfWidth
 *     v2 = hiXY - normal(hiTangent) * halfWidth
 *     v3 = loXY - normal(loTangent) * halfWidth
 *
 * Tangents are expected normalised. Normal = (-ty, +tx) (90° CCW).
 * On a straight centerline loTangent == hiTangent and the result is
 * a rectangle identical to the old buildSeamPolygon output.
 */
function buildSeamParallelogram(
    loXY: { x: number; y: number },
    loTangent: { tx: number; ty: number },
    hiXY: { x: number; y: number },
    hiTangent: { tx: number; ty: number },
    halfWidth: number,
): number[][] {
    const loNx = -loTangent.ty;
    const loNy = loTangent.tx;
    const hiNx = -hiTangent.ty;
    const hiNy = hiTangent.tx;
    return [
        [loXY.x + loNx * halfWidth, loXY.y + loNy * halfWidth], // v0
        [hiXY.x + hiNx * halfWidth, hiXY.y + hiNy * halfWidth], // v1
        [hiXY.x - hiNx * halfWidth, hiXY.y - hiNy * halfWidth], // v2
        [loXY.x - loNx * halfWidth, loXY.y - loNy * halfWidth], // v3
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

    // P017 — always chunk, even for flat (no layered nodes) tracks.
    const runs = buildRuns(perSampleLayer);

    const N = perSampleLayer.length;
    const isSingleFullLoop = runs.length === 1 && runs[0].indices.length === N;

    // E41 — pre-compute seam metadata. Seam-edge XYs are obtained by
    // walking the centerline arc by ±seamDepth from samples[i] (not
    // a straight-line extrapolation), AND the tangent at each
    // seam-edge XY is the centerline tangent at that on-curve XY.
    // The ramp polygon is a parallelogram built from those two
    // independent (XY, tangent) pairs. Both ramp and chunk ribbon
    // use the same formula at the same XY → shared-vertex invariant
    // holds on any curvature. See E41 NOTES.md.
    const defaultRampLength = halfWidth * 0.8;
    // Average sample spacing for the arc-walk math. Samples are
    // arc-length uniform via EditorPath.resampleWithParams. For a
    // closed centerline all N adjacent distances (including the
    // wrap edge) are equal, so dividing by (N − 1) with the wrap
    // excluded gives the same value as dividing by N with it
    // included. We deliberately exclude the wrap edge so unit-test
    // fixtures with non-closed sample arrays (e.g. a linear x-axis
    // run) don't poison sampleSpacing with a huge bogus jump.
    let totalArcLen = 0;
    for (let i = 1; i < samples.length; i++) {
        totalArcLen += Math.hypot(samples[i].x - samples[i - 1].x, samples[i].y - samples[i - 1].y);
    }
    const sampleSpacing = samples.length > 1 ? totalArcLen / (samples.length - 1) : 1;
    interface SeamMeta {
        i: number;
        samplePoint: { x: number; y: number };
        seamDepth: number;
        rampLength: number;
        fromLayer: number;
        toLayer: number;
        polygon: number[][];
        fromSideEdgeXY: { x: number; y: number };
        fromSideTangent: { tx: number; ty: number };
        toSideEdgeXY: { x: number; y: number };
        toSideTangent: { tx: number; ty: number };
        override: SeamOverride | undefined;
    }
    const seamsByIdx = new Map<number, SeamMeta>();
    for (let i = 1; i < perSampleLayer.length; i++) {
        const prevLayer = perSampleLayer[i - 1];
        const curLayer = perSampleLayer[i];
        if (prevLayer === curLayer) continue;
        const samplePoint = samples[i];
        const seamNodeIdx = sampleToNodeIndex(samples[i].sFrac, centerPath.length, nodeArcLengthFractions);
        const seamNodeId = centerPath[seamNodeIdx]?.id ?? '';
        const override = overrideByNode.get(seamNodeId);
        const rampLength = override?.rampLength
            ?? (override?.rampLengthFraction !== undefined ? halfWidth * 1.6 * override.rampLengthFraction : defaultRampLength);
        const seamDepth = rampLength / 2;
        // E41 — arc-walk to the on-centerline seam-edge XYs.
        const lo = arcWalkFromSample(samples, i, -seamDepth, sampleSpacing);
        const hi = arcWalkFromSample(samples, i, +seamDepth, sampleSpacing);
        const polygon = buildSeamParallelogram(
            { x: lo.x, y: lo.y }, lo.tangent,
            { x: hi.x, y: hi.y }, hi.tangent,
            halfWidth,
        );
        seamsByIdx.set(i, {
            i,
            samplePoint: { x: samplePoint.x, y: samplePoint.y },
            seamDepth, rampLength,
            fromLayer: prevLayer, toLayer: curLayer,
            polygon,
            fromSideEdgeXY: { x: lo.x, y: lo.y },
            fromSideTangent: lo.tangent,
            toSideEdgeXY:   { x: hi.x, y: hi.y },
            toSideTangent:  hi.tangent,
            override,
        });
    }

    const extraRegions: TrackRegion[] = [];
    runs.forEach((run, idx) => {
        if (run.indices.length < 1) return;
        const firstIdx = run.indices[0];
        const lastIdx = run.indices[run.indices.length - 1];

        // Incoming seam = the transition INTO this run's layer (at
        // sample index = run's first). Outgoing seam = transition OUT
        // of this run's layer (at sample index = run's last + 1, with
        // wrap). For a single-loop flat track, both are undefined.
        const incomingSeam = isSingleFullLoop ? undefined : seamsByIdx.get(firstIdx);
        const outgoingSeam = isSingleFullLoop ? undefined : seamsByIdx.get((lastIdx + 1) % N);

        // Build the run's polyline points. The first and last points
        // are SYNTHESIZED at the seam-edge XYs so the ribbon's offset
        // computation lands its outer/inner vertices exactly on the
        // ramp polygon's adjacent edge (= shared vertices with v1/v2
        // or v0/v3). Interior samples that fall inside either ramp
        // polygon are skipped — they'd otherwise produce chunk
        // vertices inside the ramp area (violating E40.5).
        const points: { x: number; y: number }[] = [];
        const widths: number[] = [];
        if (incomingSeam) {
            // This run is on the TO-layer side of the incoming seam.
            points.push(incomingSeam.toSideEdgeXY);
            widths.push(widthProfile[firstIdx] ?? 1);
        }
        for (const i of run.indices) {
            const s = samples[i];
            const insideIn = incomingSeam && pointInPolygonChunker(s.x, s.y, incomingSeam.polygon);
            const insideOut = outgoingSeam && pointInPolygonChunker(s.x, s.y, outgoingSeam.polygon);
            if (insideIn || insideOut) continue;
            points.push({ x: s.x, y: s.y });
            widths.push(widthProfile[i] ?? 1);
        }
        if (outgoingSeam) {
            // This run is on the FROM-layer side of the outgoing seam.
            points.push(outgoingSeam.fromSideEdgeXY);
            widths.push(widthProfile[lastIdx] ?? 1);
        }
        if (points.length < 2) return;
        // E41.3 — pass the seam tangents into generateOpenRibbon so
        // the ribbon's first/last offset normal matches the ramp
        // polygon's normal at the same XY exactly. Without these
        // overrides the endpoint tangent degenerates to the
        // direction (firstPoint → secondInteriorPoint), which on a
        // curve is slightly off the centerline tangent and shifts
        // the chunk's offset away from the ramp's v1/v2 corner.
        const startTangent = incomingSeam?.toSideTangent;
        const endTangent = outgoingSeam?.fromSideTangent;
        const ribbon = isSingleFullLoop
            ? generateClosedRibbon(points, halfWidth, widths)
            : generateOpenRibbon(points, halfWidth, widths, startTangent, endTangent);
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

    // E40.1 — autoTransitions reuse the pre-computed seamsByIdx so
    // there's exactly ONE seam polygon per transition AND the chunk
    // ribbons (above) align with it via shared seam-edge XYs.
    // `renderExtension = 0` because chunks no longer extend past the
    // seam — the per-layer carve in `drawLayer` is now a no-op
    // (deleted entirely in E40.4).
    const autoTransitions: LayerTransition[] = [];
    for (const seam of seamsByIdx.values()) {
        autoTransitions.push({
            id: `auto_seam_${seam.i}_${seam.fromLayer}_to_${seam.toLayer}`,
            polygon: seam.polygon,
            renderExtension: 0,
            fromLayer: seam.fromLayer,
            toLayer: seam.toLayer,
            kind: seam.override?.kind ?? 'ramp',
            launchZVelocity: seam.override?.launchZVelocity ?? 0,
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
