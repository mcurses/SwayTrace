/**
 * Chunked-track layer geometry — extracted from Track in E34.2.
 *
 * Owns:
 *  - `extraLayers` (per-layer LayerCollision dispatch data used by
 *    getWallHit on Track).
 *  - The parallel "for-render" arrays (extraBoundariesForRender,
 *    extraStrokesForRender, extraLayerForRender, extraBridgeOverForRender)
 *    that drive the compositeTrack draw + lighting bake.
 *  - `suppressPrimary` (whether to skip the legacy layer-0 single-loop
 *    bounds; true for chunked fig-8 / multi-region tracks).
 *  - Spatial queries: `geoLayerAt`, `isUnderRealBridgeCrossing`,
 *    `signedDistanceToBridgeAt`, `distanceToLayerChunks`.
 *
 * Track keeps the primary (layer 0) boundaries + ringAreas/outerIndex/
 * inwardSign because `getWallHit` needs them at the same dispatch step
 * to construct a LayerCollision when no extra-layer entry exists.
 */
import { pointInPolygon, pointToSegmentDistance } from '../../utils/GeometryUtils';
import { computeSignedArea } from './trackGeometryQueries';

export interface LayerCollision {
    boundaries: number[][][];
    ringAreas: number[];
    outerIndex: number;
    inwardSign: number[];
    /**
     * Topology hint. 'outerWithHoles' = legacy primary bounds where the
     * largest ring is the outer track and smaller rings are inner islands
     * (collision normals get flipped on the holes). 'ribbons' = each ring
     * is an independent closed ribbon (e.g. fig-8 lobe arcs); never flip.
     */
    kind: 'outerWithHoles' | 'ribbons';
    /**
     * Open polylines used for COLLISION (parallel to boundaries). When
     * present, getWallHit walks these instead of the closed boundary —
     * skips the cap edges that would block the car at chunk seams.
     */
    walls?: number[][][];
}

export interface ExtraRegionInput {
    layer: number;
    boundaries: number[][][];
    strokes?: number[][][];
    bridgeOver?: boolean;
}

// P127 — pad applied to cached chunk AABBs so stroke extensions /
// seam overshoot drawn slightly outside the boundary rings stay
// inside the cull box.
const CHUNK_AABB_PAD = 128;

export class TrackLayerGeometry {
    private extraLayers: Map<number, LayerCollision> = new Map();
    // P127 — per-layer AABB over every chunk ring at that layer,
    // padded by CHUNK_AABB_PAD. Rebuilt in setRegions.
    private layerAABBs: Map<number, [number, number, number, number]> = new Map();
    private extraBoundariesForRender: number[][][][] = [];
    /** Per-region open polylines parallel to boundariesForRender. */
    private extraStrokesForRender: (number[][][] | undefined)[] = [];
    private extraLayerForRender: number[] = [];
    /** Per-region flag: true when the chunk's polygon covers centerline samples
     *  of a DIFFERENT layer. Used by isUnderRealBridgeCrossing. */
    private extraBridgeOverForRender: boolean[] = [];
    private suppressPrimary: boolean = false;

    setRegions(regions: ExtraRegionInput[]): void {
        this.extraLayers.clear();
        this.layerAABBs.clear();
        this.extraBoundariesForRender = [];
        this.extraStrokesForRender = [];
        this.extraLayerForRender = [];
        this.extraBridgeOverForRender = [];
        // Render bottom-up so higher layers (bridges) paint over lower
        // ones (lobe surfaces) — covers the chunk caps that would
        // otherwise show as black strokes inside the track.
        const sortedRegions = [...regions].sort((a, b) => a.layer - b.layer);
        for (const region of sortedRegions) {
            const ringAreas = region.boundaries.map((ring) => computeSignedArea(ring));
            const outerIndex = ringAreas.reduce(
                (maxIdx, area, idx, areas) =>
                    Math.abs(area) > Math.abs(areas[maxIdx]) ? idx : maxIdx,
                0,
            );
            const inwardSign = ringAreas.map((area) => (area >= 0 ? 1 : -1));

            const existing = this.extraLayers.get(region.layer);
            if (existing) {
                // Merge: append all rings to the existing layer's data.
                existing.boundaries.push(...region.boundaries);
                existing.ringAreas.push(...ringAreas);
                existing.inwardSign.push(...inwardSign);
                if (region.strokes) {
                    existing.walls = [...(existing.walls ?? []), ...region.strokes];
                }
                // outerIndex stays — pick the largest absolute area across all rings.
                const absAreas = existing.ringAreas.map((a) => Math.abs(a));
                existing.outerIndex = absAreas.indexOf(Math.max(...absAreas));
            } else {
                this.extraLayers.set(region.layer, {
                    boundaries: [...region.boundaries],
                    ringAreas: [...ringAreas],
                    outerIndex,
                    inwardSign: [...inwardSign],
                    kind: 'ribbons',
                    walls: region.strokes ? [...region.strokes] : undefined,
                });
            }
            this.extraBoundariesForRender.push(region.boundaries);
            this.extraStrokesForRender.push(region.strokes);
            this.extraLayerForRender.push(region.layer);
            this.extraBridgeOverForRender.push(region.bridgeOver ?? false);
            // P127 — grow this layer's cached AABB over every ring
            // (boundaries AND stroke polylines, both get painted).
            this.growLayerAABB(region.layer, region.boundaries);
            if (region.strokes) this.growLayerAABB(region.layer, region.strokes);
        }
    }

    private growLayerAABB(layer: number, rings: number[][][]): void {
        let box = this.layerAABBs.get(layer);
        for (const ring of rings) {
            for (const p of ring) {
                const x0 = p[0] - CHUNK_AABB_PAD, x1 = p[0] + CHUNK_AABB_PAD;
                const y0 = p[1] - CHUNK_AABB_PAD, y1 = p[1] + CHUNK_AABB_PAD;
                if (!box) {
                    box = [x0, y0, x1, y1];
                    this.layerAABBs.set(layer, box);
                } else {
                    if (x0 < box[0]) box[0] = x0;
                    if (y0 < box[1]) box[1] = y0;
                    if (x1 > box[2]) box[2] = x1;
                    if (y1 > box[3]) box[3] = y1;
                }
            }
        }
    }

    /**
     * P127 — padded AABB over every chunk ring at `layer`, or null when
     * the layer has no chunked regions.
     */
    getLayerChunkAABB(layer: number): readonly [number, number, number, number] | null {
        return this.layerAABBs.get(layer) ?? null;
    }

    setSuppressPrimary(suppress: boolean): void { this.suppressPrimary = suppress; }
    isPrimarySuppressed(): boolean { return this.suppressPrimary; }
    /** Direct accessor for getWallHit to look up an extra-layer collision (read-only intent). */
    getCollisionForLayer(layer: number): LayerCollision | undefined { return this.extraLayers.get(layer); }
    hasExtraLayers(): boolean { return this.extraLayers.size > 0; }
    getBoundariesForRender(): number[][][][] { return this.extraBoundariesForRender; }
    getStrokesForRender(): (number[][][] | undefined)[] { return this.extraStrokesForRender; }
    getLayerForRender(): number[] { return this.extraLayerForRender; }
    getBridgeOverForRender(): boolean[] { return this.extraBridgeOverForRender; }
    /** Layers present in the chunked extra regions (deduped, sorted). */
    getExtraRenderLayers(): number[] {
        const set = new Set<number>();
        for (const l of this.extraLayerForRender) set.add(l);
        return [...set].sort((a, b) => a - b);
    }

    /**
     * P018 — Highest-containing layer for an XY (or null if not inside
     * any chunked region). Used by the runtime to snap `car.layer` to
     * actual geometry instead of relying on small transition polygons.
     */
    geoLayerAt(x: number, y: number): number | null {
        if (this.extraLayers.size === 0) return null;
        let bestLayer: number | null = null;
        for (const [layer, data] of this.extraLayers) {
            for (const ring of data.boundaries) {
                if (pointInPolygon(x, y, ring)) {
                    if (bestLayer === null || layer > bestLayer) bestLayer = layer;
                    break;
                }
            }
        }
        return bestLayer;
    }

    /**
     * True iff `(x, y)` is inside a chunk at `higherLayer` flagged as a
     * bridge (extraBridgeOverForRender). Stable per-XY; binary; cheap.
     *
     * NOTE: a single L>0 chunk often spans both the bridge crossing AND
     * the ramps leading to/from it; this flag is true everywhere within
     * the chunk's polygon — including the ramp foot. The caller (the
     * WorldRenderer fade gate) must compose this with the E14.6 ramp-
     * suppression factor to avoid fading at the ramp.
     */
    isUnderRealBridgeCrossing(x: number, y: number, higherLayer: number): boolean {
        for (let i = 0; i < this.extraBoundariesForRender.length; i++) {
            if (this.extraLayerForRender[i] !== higherLayer) continue;
            if (!this.extraBridgeOverForRender[i]) continue;
            const rings = this.extraBoundariesForRender[i];
            for (const ring of rings) {
                if (pointInPolygon(x, y, ring)) return true;
            }
        }
        return false;
    }

    /**
     * P034 — Signed Euclidean distance from (x, y) to the nearest chunk
     * polygon at `higherLayer` flagged as a bridge. Negative inside any
     * such polygon, positive outside, +Infinity when none exist. Used by
     * the renderer's "glow" fade so the bridge alpha can drop BEFORE the
     * car enters the polygon.
     */
    signedDistanceToBridgeAt(x: number, y: number, higherLayer: number): number {
        let bestDist = Infinity;
        let inside = false;
        for (let i = 0; i < this.extraBoundariesForRender.length; i++) {
            if (this.extraLayerForRender[i] !== higherLayer) continue;
            if (!this.extraBridgeOverForRender[i]) continue;
            for (const ring of this.extraBoundariesForRender[i]) {
                if (ring.length < 3) continue;
                if (pointInPolygon(x, y, ring)) inside = true;
                for (let i2 = 0, j = ring.length - 1; i2 < ring.length; j = i2++) {
                    const d = pointToSegmentDistance(x, y, ring[j][0], ring[j][1], ring[i2][0], ring[i2][1]);
                    if (d < bestDist) bestDist = d;
                }
            }
        }
        if (!Number.isFinite(bestDist)) return Infinity;
        return inside ? -bestDist : bestDist;
    }

    /**
     * Signed distance to the nearest extra-layer chunk at `layer`
     * (negative inside, positive outside, Infinity when no chunk exists
     * at that layer). Used for layer-transition gates and ramp fades.
     */
    distanceToLayerChunks(x: number, y: number, layer: number): number {
        const data = this.extraLayers.get(layer);
        if (!data) return Infinity;
        let bestDist = Infinity;
        let inside = false;
        for (const ring of data.boundaries) {
            if (pointInPolygon(x, y, ring)) inside = true;
            for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
                const d = pointToSegmentDistance(x, y, ring[j][0], ring[j][1], ring[i][0], ring[i][1]);
                if (d < bestDist) bestDist = d;
            }
        }
        return inside ? -bestDist : bestDist;
    }
}
