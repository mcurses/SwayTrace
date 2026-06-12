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
import { expandSlicedModelBlobs } from './modelFeature';
import { liveDebug } from '../debug/LiveDebugStream';
import { contours as d3contours } from 'd3-contour';

export interface MountainBlob {
    layer: number;
    /** Closed ring of [x, y] world coords. First and last point are NOT duplicated. */
    polygon: number[][];
    /**
     * P066 — decimated version of `polygon` capped at ~SIMPLE_TARGET
     * vertices. Used by the ramp shadow path (drawShadowsForRamps →
     * tracePolygon) which does non-affine per-vertex projection through
     * the tilted warp. d3-contour blobs at peak layers can have 5500+
     * verts; that path was projecting every one every frame for every
     * visible ramp, spiking shadow cost to ~7ms when under a bridge.
     * Step-decimated at bake time so this is free per frame.
     * Visually identical for silhouette purposes (shadow only).
     */
    simplePolygon: number[][];
    /**
     * P054 — axis-aligned bbox in world coords [minX, minY, maxX, maxY].
     * Precomputed at bake so the per-frame fill + shadow viewport-cull
     * checks don't iterate the polygon. Required so callers don't have
     * to null-check.
     */
    aabb: [number, number, number, number];
    dominantFeatureId: string;
    fillCss: string;
    strokeCss: string;
    /**
     * E45.3 — optional hole rings (sliced-model features). Wound
     * opposite to `polygon` (GeoJSON convention), so appending them as
     * extra Path2D subpaths carves holes under the default nonzero
     * fill rule — no fill-rule changes at the draw sites.
     */
    holes?: number[][][];
    /**
     * P054 — Path2D cache, lazily populated by the renderer on first
     * fill (kept here so it lives + dies with the blob). DOM type but
     * never constructed in this pure module; render layer fills it in.
     * Cleared implicitly when computeMountainBlobs returns a fresh blob.
     */
    path?: Path2D;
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
// P066 — target vertex count for shadow-only simplified polygons. The
// ramp shadow path projects every vertex through a non-affine warp
// (tracePolygon), so the per-frame cost scales linearly with vert
// count. 64 keeps silhouettes faithful for shadow purposes (where
// only the outline matters) while cutting 5000-vert peak blobs
// down 80×.
export const SIMPLE_TARGET = 64;

/**
 * P066 — step-decimate a polygon to ~target verts. Keeps every Nth
 * vertex where N is chosen so the output length is just above target.
 * Fast (O(n)) and good enough for silhouette work; if the perceptual
 * loss ever shows up we can swap in Douglas-Peucker.
 */
export function decimatePolygon(poly: number[][], target: number): number[][] {
    if (poly.length <= target) return poly;
    const step = Math.ceil(poly.length / target);
    const out: number[][] = [];
    for (let i = 0; i < poly.length; i += step) out.push(poly[i]);
    return out;
}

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

    // E45.3 — sliced-model features skip the metaball field entirely:
    // their polygons were baked at import time, so they just transform
    // into blobs and append into the same per-layer map (after the
    // mountain loop so neither kind clobbers the other's layers).
    for (const f of features) {
        if (f.kind !== 'model') continue;
        for (const blob of expandSlicedModelBlobs(f)) {
            let arr = out.get(blob.layer);
            if (!arr) { arr = []; out.set(blob.layer, arr); }
            arr.push(blob);
        }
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

    // P049 — Sample field at every grid vertex once.
    const field = new Float64Array(gw * gh);
    for (let gy = 0; gy < gh; gy++) {
        const py = minY + gy * CELL_SIZE;
        for (let gx = 0; gx < gw; gx++) {
            const px = minX + gx * CELL_SIZE;
            field[gy * gw + gx] = evalField(px, py, sources);
        }
    }

    // P049 — Replaced the hand-rolled marching-squares + chain walker
    // with d3-contour. d3-contour handles saddle disambiguation via
    // the asymptotic decider and always emits closed GeoJSON polygons,
    // eliminating the open-chain slivers our walker produced (P048
    // diagnostics showed 58% open chains with auto-close edges up to
    // ~12000 world units). Output is one GeoJSON MultiPolygon per
    // threshold; each polygon's outer ring becomes one MountainBlob.
    // Holes (inner rings) are ignored for now — rare for mountain
    // metaballs.
    const generator = d3contours().size([gw, gh]).thresholds([ISO_THRESHOLD]);
    // d3-contour expects a regular Array; cast Float64Array which is
    // array-like and accepted at runtime.
    const features = generator(field as unknown as number[]);

    const polygons: number[][][] = [];
    let closedPolygonCount = 0;
    // d3-contour always emits closed rings, so the previous walker
    // diagnostics (open chains, auto-close edges, boundary segments)
    // are structurally zero. Keep the schema fields for log stability.
    const openPolygonCount = 0;
    const maxAutoCloseLen = 0;
    const boundarySegmentCount = 0;
    const segmentCount = 0;
    if (features.length > 0) {
        for (const poly of features[0].coordinates) {
            // poly[0] = outer ring in grid coords; poly[1..] = holes.
            const ring = poly[0];
            if (!ring || ring.length < 4) continue; // GeoJSON closes ring, so >= 4 points
            // Convert grid → world coords. d3-contour emits coordinates
            // in the (col, row) space of the input grid; col = gx and
            // row = gy here, matching our sampling layout.
            const worldRing: number[][] = new Array(ring.length - 1);
            for (let i = 0; i < ring.length - 1; i++) {
                const [gx, gy] = ring[i];
                worldRing[i] = [minX + gx * CELL_SIZE, minY + gy * CELL_SIZE];
            }
            polygons.push(worldRing);
            closedPolygonCount++;
        }
    }

    // Pick the dominant source at each polygon's centroid for color.
    // Also compute the AABB in the same pass so we don't iterate the
    // polygon a second time (some polygons run 5000+ verts).
    const blobs: MountainBlob[] = [];
    for (const poly of polygons) {
        let cx = 0, cy = 0;
        let bMinX = Infinity, bMinY = Infinity, bMaxX = -Infinity, bMaxY = -Infinity;
        for (const p of poly) {
            cx += p[0]; cy += p[1];
            if (p[0] < bMinX) bMinX = p[0];
            if (p[0] > bMaxX) bMaxX = p[0];
            if (p[1] < bMinY) bMinY = p[1];
            if (p[1] > bMaxY) bMaxY = p[1];
        }
        cx /= poly.length; cy /= poly.length;
        const dom = dominantSource(cx, cy, sources);
        blobs.push({
            layer,
            polygon: poly,
            simplePolygon: decimatePolygon(poly, SIMPLE_TARGET),
            aabb: [bMinX, bMinY, bMaxX, bMaxY],
            dominantFeatureId: dom.featureId,
            fillCss: dom.fillCss,
            strokeCss: dom.strokeCss,
        });
    }
    const stats: LayerStats | null = debugOn ? {
        layer,
        gridW: gw,
        gridH: gh,
        segmentCount,
        boundarySegmentCount,
        closedPolygonCount,
        openPolygonCount,
        maxAutoCloseLen,
    } : null;
    return { blobs, stats };
}

