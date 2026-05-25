/**
 * P037 — Per-layer metaball compute for mountains.
 *
 * Each `TerrainFeature` (mountain) expands into one ring per layer
 * step (`expandMountainRings`). This module groups those rings by
 * layer, sums a classic metaball scalar field `f(p) = Σ (r²/d²)` with
 * an anisotropic y-squish to match the existing ellipse look, runs
 * marching squares at the iso=1 contour, and emits closed polygons
 * per layer. Where mountains overlap at a layer, their fields merge
 * and the marched contour reads as a single organic blob; isolated
 * mountains reduce to their original ellipse (f=(r/d)²=1 ⇒ d=r).
 *
 * Color per blob: dominant mountain at the blob's centroid. The
 * dominant mountain's per-ring `fillCss` / `strokeCss` (from P035 +
 * the procedural fallback) becomes the blob's colors.
 *
 * Pure module — no DOM. Both the runtime (`Track.setTerrainFeatures`)
 * and the editor preview call it.
 */

import { TerrainFeature } from './EditorState';
import { expandMountainRings, MountainRing } from './mountainTerrain';
import { liveDebug } from '../debug/LiveDebugStream';

export interface MountainBlob {
    layer: number;
    /** Closed ring of [x, y] world coords. First and last point are NOT duplicated. */
    polygon: number[][];
    dominantFeatureId: string;
    fillCss: string;
    strokeCss: string;
}

// P047 — Reverted to 12 (was 6 in P046). P046's halving made track
// LOAD take 20s (I'd only modelled "edit-time" cost; Track.set-
// TerrainFeatures also runs the bake on load), and the sliver
// reduction was negligible — the slivers come from chain-walker
// topology errors at saddles, not from grid resolution. Cell size
// 12 was the original P037 value.
const CELL_SIZE = 12;
const ISO_THRESHOLD = 1.0;
const FIELD_Y_SQUISH = 0.7;

interface FieldSource {
    cx: number; cy: number;
    rSq: number;
    featureId: string;
    fillCss: string;
    strokeCss: string;
}

function evalField(px: number, py: number, sources: FieldSource[]): number {
    let f = 0;
    for (const s of sources) {
        const dx = px - s.cx;
        const dy = (py - s.cy) / FIELD_Y_SQUISH;
        const dSq = dx * dx + dy * dy;
        if (dSq < 1e-6) return Infinity;
        f += s.rSq / dSq;
    }
    return f;
}

function dominantSource(px: number, py: number, sources: FieldSource[]): FieldSource {
    let best = sources[0];
    let bestF = -Infinity;
    for (const s of sources) {
        const dx = px - s.cx;
        const dy = (py - s.cy) / FIELD_Y_SQUISH;
        const dSq = dx * dx + dy * dy;
        if (dSq < 1e-6) return s;
        const f = s.rSq / dSq;
        if (f > bestF) { bestF = f; best = s; }
    }
    return best;
}

export function computeMountainBlobs(features: TerrainFeature[]): Map<number, MountainBlob[]> {
    const out = new Map<number, MountainBlob[]>();
    if (features.length === 0) return out;

    // P048 — diagnostic timing + per-layer stats aggregated and emitted
    // to live-debug at the end. No behavior change.
    const debugOn = liveDebug.enabled();
    const tStart = debugOn ? performance.now() : 0;
    const layerStats: LayerStats[] = [];

    // Group ring sources by layer. Reuse expandMountainRings so we
    // inherit its color choice (per-mountain gradient or procedural).
    const ringsByLayer = new Map<number, { ring: MountainRing; featureId: string }[]>();
    for (const f of features) {
        if (f.kind !== 'mountain') continue;
        for (const r of expandMountainRings(f)) {
            let arr = ringsByLayer.get(r.layer);
            if (!arr) { arr = []; ringsByLayer.set(r.layer, arr); }
            arr.push({ ring: r, featureId: f.id });
        }
    }

    for (const [layer, rings] of ringsByLayer) {
        const sources: FieldSource[] = rings.map(({ ring, featureId }) => ({
            cx: ring.x,
            cy: ring.y,
            rSq: ring.radius * ring.radius,
            featureId,
            fillCss: ring.fillCss,
            strokeCss: ring.strokeCss,
        }));
        const { blobs, stats } = marchAndStitch(sources, layer, debugOn);
        if (blobs.length > 0) out.set(layer, blobs);
        if (debugOn && stats) layerStats.push(stats);
    }

    if (debugOn) {
        const tElapsed = +(performance.now() - tStart).toFixed(1);
        let totalSegments = 0, totalBoundarySegments = 0;
        let totalClosed = 0, totalOpen = 0;
        let maxAutoClose = 0;
        for (const s of layerStats) {
            totalSegments += s.segmentCount;
            totalBoundarySegments += s.boundarySegmentCount;
            totalClosed += s.closedPolygonCount;
            totalOpen += s.openPolygonCount;
            if (s.maxAutoCloseLen > maxAutoClose) maxAutoClose = s.maxAutoCloseLen;
        }
        liveDebug.emit({
            t: performance.now(),
            kind: 'mountainBlobsBake',
            featureCount: features.length,
            elapsedMs: tElapsed,
            totalSegments,
            // P048 — segments emitted by cells at the grid boundary.
            // If non-trivial, the grid pad is too small for the summed
            // metaball field's iso-contour (which extends BEYOND any
            // single ring's bbox when neighbours contribute). These
            // boundary segments produce open chains the walker can't
            // close → slivers.
            totalBoundarySegments,
            totalClosed,
            totalOpen,
            // Worst-case auto-close edge length across all open chains
            // (Euclidean distance from polygon[0] to polygon[last]).
            // Long values = visible slivers.
            maxAutoCloseLen: +maxAutoClose.toFixed(1),
            layers: layerStats.map(s => ({
                L: s.layer,
                grid: `${s.gridW}x${s.gridH}`,
                seg: s.segmentCount,
                bSeg: s.boundarySegmentCount,
                closed: s.closedPolygonCount,
                open: s.openPolygonCount,
                maxAC: +s.maxAutoCloseLen.toFixed(1),
            })),
        });
    }
    return out;
}

interface LayerStats {
    layer: number;
    gridW: number;
    gridH: number;
    segmentCount: number;
    boundarySegmentCount: number;
    closedPolygonCount: number;
    openPolygonCount: number;
    maxAutoCloseLen: number;
}

interface Segment { keyA: string; pA: [number, number]; keyB: string; pB: [number, number]; }

function marchAndStitch(
    sources: FieldSource[],
    layer: number,
    debugOn: boolean,
): { blobs: MountainBlob[]; stats: LayerStats | null } {
    // World bbox over all sources, anisotropic (y extent scaled by squish).
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const s of sources) {
        const r = Math.sqrt(s.rSq);
        if (s.cx - r < minX) minX = s.cx - r;
        if (s.cx + r > maxX) maxX = s.cx + r;
        const ry = r * FIELD_Y_SQUISH;
        if (s.cy - ry < minY) minY = s.cy - ry;
        if (s.cy + ry > maxY) maxY = s.cy + ry;
    }
    // Pad by 2 cells so the contour has clean off-iso vertices to anchor.
    const pad = CELL_SIZE * 2;
    minX -= pad; minY -= pad; maxX += pad; maxY += pad;

    const gw = Math.ceil((maxX - minX) / CELL_SIZE) + 1;
    const gh = Math.ceil((maxY - minY) / CELL_SIZE) + 1;
    if (gw < 2 || gh < 2) return { blobs: [], stats: null };
    let boundarySegmentCount = 0;

    // Sample field at every grid vertex once; cells look up shared values.
    const field = new Float64Array(gw * gh);
    for (let gy = 0; gy < gh; gy++) {
        const py = minY + gy * CELL_SIZE;
        for (let gx = 0; gx < gw; gx++) {
            const px = minX + gx * CELL_SIZE;
            field[gy * gw + gx] = evalField(px, py, sources);
        }
    }

    // Marching squares → segments with stable per-cell-edge keys so
    // shared edges between adjacent cells produce identical keys
    // (drives the chain walk below).
    const segments: Segment[] = [];

    for (let gy = 0; gy < gh - 1; gy++) {
        for (let gx = 0; gx < gw - 1; gx++) {
            const fNW = field[gy * gw + gx];
            const fNE = field[gy * gw + (gx + 1)];
            const fSE = field[(gy + 1) * gw + (gx + 1)];
            const fSW = field[(gy + 1) * gw + gx];
            let idx = 0;
            if (fNW >= ISO_THRESHOLD) idx |= 8;
            if (fNE >= ISO_THRESHOLD) idx |= 4;
            if (fSE >= ISO_THRESHOLD) idx |= 2;
            if (fSW >= ISO_THRESHOLD) idx |= 1;
            if (idx === 0 || idx === 15) continue;

            const xNW = minX + gx * CELL_SIZE, yNW = minY + gy * CELL_SIZE;
            const xNE = xNW + CELL_SIZE;
            const ySW = yNW + CELL_SIZE;

            const pN = (): [number, number] => lerpEdge(xNW, yNW, fNW, xNE, yNW, fNE);
            const pE = (): [number, number] => lerpEdge(xNE, yNW, fNE, xNE, ySW, fSE);
            const pS = (): [number, number] => lerpEdge(xNW, ySW, fSW, xNE, ySW, fSE);
            const pW = (): [number, number] => lerpEdge(xNW, yNW, fNW, xNW, ySW, fSW);

            const kN = `H_${gx}_${gy}`;
            const kS = `H_${gx}_${gy + 1}`;
            const kW = `V_${gx}_${gy}`;
            const kE = `V_${gx + 1}_${gy}`;

            // P048 — boundary-cell segment counter (diagnostic). Cells
            // ranging 0..gw-2 / 0..gh-2; boundary cells are first/last
            // row or column. Segments here clip the contour against
            // the grid bbox = open chains.
            if (debugOn && (gx === 0 || gx === gw - 2 || gy === 0 || gy === gh - 2)) {
                boundarySegmentCount += (idx === 5 || idx === 10) ? 2 : 1;
            }

            switch (idx) {
                case 1: segments.push({ keyA: kW, pA: pW(), keyB: kS, pB: pS() }); break;
                case 2: segments.push({ keyA: kS, pA: pS(), keyB: kE, pB: pE() }); break;
                case 3: segments.push({ keyA: kW, pA: pW(), keyB: kE, pB: pE() }); break;
                case 4: segments.push({ keyA: kN, pA: pN(), keyB: kE, pB: pE() }); break;
                case 5: {
                    // Saddle: NE + SW inside. P043 — disambiguate via the
                    // ACTUAL field at the cell center (not corner average).
                    // The metaball field is wildly non-linear (1/d² spike at
                    // each source) so corner-averages lie, picking the wrong
                    // topology and producing slivers when the walker stitches
                    // mismatched segments.
                    const fC = evalField(minX + (gx + 0.5) * CELL_SIZE, minY + (gy + 0.5) * CELL_SIZE, sources);
                    if (fC >= ISO_THRESHOLD) {
                        // Insides merge → contour isolates each OUTSIDE corner.
                        segments.push({ keyA: kW, pA: pW(), keyB: kN, pB: pN() });
                        segments.push({ keyA: kE, pA: pE(), keyB: kS, pB: pS() });
                    } else {
                        // Insides isolated → contour wraps each individually.
                        segments.push({ keyA: kN, pA: pN(), keyB: kE, pB: pE() });
                        segments.push({ keyA: kW, pA: pW(), keyB: kS, pB: pS() });
                    }
                    break;
                }
                case 6: segments.push({ keyA: kN, pA: pN(), keyB: kS, pB: pS() }); break;
                case 7: segments.push({ keyA: kN, pA: pN(), keyB: kW, pB: pW() }); break;
                case 8: segments.push({ keyA: kN, pA: pN(), keyB: kW, pB: pW() }); break;
                case 9: segments.push({ keyA: kN, pA: pN(), keyB: kS, pB: pS() }); break;
                case 10: {
                    // Saddle: NW + SE inside. P043 — true center sample
                    // (see case 5 comment).
                    const fC = evalField(minX + (gx + 0.5) * CELL_SIZE, minY + (gy + 0.5) * CELL_SIZE, sources);
                    if (fC >= ISO_THRESHOLD) {
                        segments.push({ keyA: kN, pA: pN(), keyB: kE, pB: pE() });
                        segments.push({ keyA: kW, pA: pW(), keyB: kS, pB: pS() });
                    } else {
                        segments.push({ keyA: kW, pA: pW(), keyB: kN, pB: pN() });
                        segments.push({ keyA: kE, pA: pE(), keyB: kS, pB: pS() });
                    }
                    break;
                }
                case 11: segments.push({ keyA: kN, pA: pN(), keyB: kE, pB: pE() }); break;
                case 12: segments.push({ keyA: kW, pA: pW(), keyB: kE, pB: pE() }); break;
                case 13: segments.push({ keyA: kE, pA: pE(), keyB: kS, pB: pS() }); break;
                case 14: segments.push({ keyA: kW, pA: pW(), keyB: kS, pB: pS() }); break;
            }
        }
    }

    if (segments.length === 0) {
        return {
            blobs: [],
            stats: debugOn ? { layer, gridW: gw, gridH: gh, segmentCount: 0,
                boundarySegmentCount: 0, closedPolygonCount: 0, openPolygonCount: 0,
                maxAutoCloseLen: 0 } : null,
        };
    }

    // Build adjacency: edge-key → indices of segments touching that key.
    // Each non-saddle segment puts 2 entries; saddle cells contribute 4
    // (2 segments × 2 keys), naturally hooking neighbours via shared keys.
    const adj = new Map<string, number[]>();
    for (let i = 0; i < segments.length; i++) {
        const s = segments[i];
        let a = adj.get(s.keyA); if (!a) { a = []; adj.set(s.keyA, a); } a.push(i);
        let b = adj.get(s.keyB); if (!b) { b = []; adj.set(s.keyB, b); } b.push(i);
    }

    // P045 — Bidirectional chain walker. For each unused seed
    // segment, walk FORWARD (via keyB) collecting points until the
    // chain either:
    //   (a) returns to startKey ⇒ closed loop, push as-is, done.
    //   (b) dead-ends (no unused candidate, or no entry in adj) ⇒
    //       chain is open in this direction. THEN walk BACKWARD from
    //       the seed (via keyA) to discover the OTHER half. Combined
    //       polygon = reverse(backward) ++ [seed.pA] ++ forward.
    //
    // The seed sits in the middle of an open chain; a forward-only
    // walk (the pre-P045 code) missed everything on the keyA side,
    // dropped those segments entirely when subsequent outer
    // iterations skipped them as "used"... actually they're still
    // unused, so the next outer iteration would seed them and walk
    // forward from there too, producing a SECOND polygon that's the
    // missing half. So forward-only would have produced TWO
    // disconnected pieces per open chain (one tiny half each), and
    // both get auto-closed by canvas — explaining the sliver
    // pattern. Bidirectional walk fuses them into ONE chain whose
    // two endpoints are the chain's real ends (usually close
    // together at a saddle ambiguity); the implicit canvas auto-
    // close edge between them is then short instead of long.
    const used = new Uint8Array(segments.length);
    const polygons: number[][][] = [];
    // P048 — per-polygon stats kept parallel to `polygons` so the final
    // emit can report closed vs open counts and the max auto-close edge
    // length.
    let closedPolygonCount = 0;
    let openPolygonCount = 0;
    let maxAutoCloseLen = 0;
    for (let start = 0; start < segments.length; start++) {
        if (used[start]) continue;
        used[start] = 1;
        const startKey = segments[start].keyA;

        // Forward walk: from seed.pA, step via keyB.
        const forwardPoints: number[][] = [];
        let nextKey = segments[start].keyB;
        let nextPoint: [number, number] = segments[start].pB;
        let safety = segments.length + 4;
        let forwardClosed = false;
        while (safety-- > 0) {
            if (nextKey === startKey) { forwardClosed = true; break; }
            forwardPoints.push([nextPoint[0], nextPoint[1]]);
            const cands = adj.get(nextKey);
            if (!cands) break;
            let foundIdx = -1;
            for (const ci of cands) {
                if (!used[ci]) { foundIdx = ci; break; }
            }
            if (foundIdx === -1) break;
            const seg = segments[foundIdx];
            used[foundIdx] = 1;
            if (seg.keyA === nextKey) {
                nextKey = seg.keyB;
                nextPoint = seg.pB;
            } else {
                nextKey = seg.keyA;
                nextPoint = seg.pA;
            }
        }

        if (forwardClosed) {
            // Closed loop — polygon is [seed.pA, ...forwardPoints].
            const poly: number[][] = [[segments[start].pA[0], segments[start].pA[1]]];
            for (const p of forwardPoints) poly.push(p);
            if (poly.length >= 3) {
                polygons.push(poly);
                closedPolygonCount++;
            }
            continue;
        }

        // Open chain — walk backward from seed via keyA.
        const backwardPoints: number[][] = [];
        let prevKey = segments[start].keyA;
        safety = segments.length + 4;
        while (safety-- > 0) {
            const cands = adj.get(prevKey);
            if (!cands) break;
            let foundIdx = -1;
            for (const ci of cands) {
                if (!used[ci]) { foundIdx = ci; break; }
            }
            if (foundIdx === -1) break;
            const seg = segments[foundIdx];
            used[foundIdx] = 1;
            let nextBackPoint: [number, number];
            if (seg.keyA === prevKey) {
                nextBackPoint = seg.pB;
                prevKey = seg.keyB;
            } else {
                nextBackPoint = seg.pA;
                prevKey = seg.keyA;
            }
            backwardPoints.push([nextBackPoint[0], nextBackPoint[1]]);
        }

        // Combined polygon order: reverse(backward) ++ [seed.pA] ++ forward.
        // backwardPoints[0] = first step backward (near seed); last = furthest.
        // Reverse so chain reads furthest-back → near-back → seed → near-fwd → furthest-fwd.
        const poly: number[][] = [];
        for (let i = backwardPoints.length - 1; i >= 0; i--) poly.push(backwardPoints[i]);
        poly.push([segments[start].pA[0], segments[start].pA[1]]);
        for (const p of forwardPoints) poly.push(p);
        if (poly.length >= 3) {
            polygons.push(poly);
            openPolygonCount++;
            // P048 — canvas auto-closes by drawing an implicit edge from
            // poly[last] back to poly[0]. Length of that edge = the
            // sliver length the user sees. Track the max so we know
            // whether residual slivers are large or just hairlines.
            const first = poly[0], last = poly[poly.length - 1];
            const acLen = Math.hypot(first[0] - last[0], first[1] - last[1]);
            if (acLen > maxAutoCloseLen) maxAutoCloseLen = acLen;
        }
    }

    // Pick the dominant source at each polygon's centroid for color.
    const blobs: MountainBlob[] = [];
    for (const poly of polygons) {
        let cx = 0, cy = 0;
        for (const p of poly) { cx += p[0]; cy += p[1]; }
        cx /= poly.length; cy /= poly.length;
        const dom = dominantSource(cx, cy, sources);
        blobs.push({
            layer,
            polygon: poly,
            dominantFeatureId: dom.featureId,
            fillCss: dom.fillCss,
            strokeCss: dom.strokeCss,
        });
    }
    const stats: LayerStats | null = debugOn ? {
        layer,
        gridW: gw,
        gridH: gh,
        segmentCount: segments.length,
        boundarySegmentCount,
        closedPolygonCount,
        openPolygonCount,
        maxAutoCloseLen,
    } : null;
    return { blobs, stats };
}

function lerpEdge(
    x1: number, y1: number, f1: number,
    x2: number, y2: number, f2: number,
): [number, number] {
    const t = (f1 === f2) ? 0.5 : Math.max(0, Math.min(1, (ISO_THRESHOLD - f1) / (f2 - f1)));
    return [x1 + (x2 - x1) * t, y1 + (y2 - y1) * t];
}
