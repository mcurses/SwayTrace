/**
 * Per-track lighting bake (E34.6 — extracted from Track).
 *
 * Owns:
 *  - The PointLightGL handle + its output canvas sizing
 *  - The per-receiver-layer baked canvas cache (`canvases`)
 *  - The flat-composite ramp-carved variant (`canvasesForFlat`)
 *  - The dedicated ramp lighting canvas (`rampLitCanvas`)
 *  - World-rect bounds of the most recent bake
 *  - Last bake duration in ms (for the auto-skip gate)
 *
 * Track passes in the inputs (lamps, boundaries, ramp polygons, etc.)
 * and reads back the cached canvases via getter methods. The module
 * has no direct reference to Track itself — only the pure data shape
 * defined by `LightingBakeInput`.
 */
import polygonClipping from 'polygon-clipping';
import { TrackBakeBoundaries } from './trackTypes';
import { StreetLamp } from '../../decor/streetLamps';
import { PointLightGL, OccluderPolygon, PointLight } from '../../render/PointLightGL';
import { HEIGHT_PER_LAYER } from '../../render/geometry';

const LIGHTING_BAKE_AUTO_THRESHOLD_MS = 200;
const LIGHTING_BAKE_TIME_KEY_PREFIX = 'lighting_bake_ms__';
const LIGHTING_BAKE_RES_FACTOR = 0.5; // bake at half-res of map size

export interface LightingBakeInput {
    /** Auto-placed street lamps; one per kerb position. */
    streetLamps: readonly StreetLamp[];
    /** Map size in world units (used as a fallback when lamps are empty). */
    mapSize: { width: number; height?: number };
    /** Layers the road actually exists on (no canvas baked for purely-mountain layers). */
    roadLayers: readonly number[];
    /** Centerline samples — bound the road extent the mask path needs. */
    centerlineSamples: readonly { x: number; y: number }[];
    /** Primary closed-loop boundaries (layer 0 if not suppressed). */
    boundaries: TrackBakeBoundaries;
    /** Whether to skip primary boundary at layer 0 (suppress = chunked track). */
    suppressPrimary: boolean;
    /** Per-extra-layer chunk data, indexed by `extraLayerForRender[i]`. */
    extraBoundariesForRender: readonly TrackBakeBoundaries[];
    extraLayerForRender: readonly number[];
    extraBridgeOverForRender: readonly boolean[];
    /** Ramp polygons (world coords); fed into the dedicated ramp bake + carved out of flat-composite. */
    rampPolygons: readonly RampPolygonInput[];
    /** Used to key the localStorage cache of last-bake-ms; '' disables caching. */
    trackName: string;
    /** Force a bake even if the cached last-bake-ms exceeds the auto threshold. */
    force: boolean;
}

export interface RampPolygonInput {
    polygon: number[][];
    fromLayer: number;
    toLayer: number;
}

export class TrackLightingBake {
    private gl: PointLightGL | null = null;
    private canvases: Map<number, HTMLCanvasElement> = new Map();
    private canvasesForFlat: Map<number, HTMLCanvasElement> = new Map();
    private rampLitCanvas: HTMLCanvasElement | null = null;
    private lastBakeMs: number | null = null;
    private worldRect: { x: number; y: number; w: number; h: number } | null = null;

    /**
     * Returns the bake duration in ms, or -1 if the bake was skipped
     * (no lamps, no GL, or auto-threshold caching kicked in).
     */
    public bake(input: LightingBakeInput): number {
        if (input.streetLamps.length === 0) {
            this.canvases.clear();
            this.canvasesForFlat.clear();
            this.rampLitCanvas = null;
            return -1;
        }
        // Lazy-init GL helper (no-op when WebGL2 unavailable).
        if (!this.gl) {
            this.gl = new PointLightGL({
                width: Math.max(1, Math.floor(input.mapSize.width * LIGHTING_BAKE_RES_FACTOR)),
                height: Math.max(1, Math.floor((input.mapSize.height ?? input.mapSize.width) * LIGHTING_BAKE_RES_FACTOR)),
            });
        }
        if (!this.gl.isEnabled()) {
            return -1;
        }
        if (!input.force && input.trackName) {
            const cachedKey = LIGHTING_BAKE_TIME_KEY_PREFIX + input.trackName;
            try {
                const cached = parseFloat(localStorage.getItem(cachedKey) ?? '');
                if (!Number.isNaN(cached) && cached > LIGHTING_BAKE_AUTO_THRESHOLD_MS) {
                    // Last time exceeded the auto-bake budget; user
                    // must press the editor "Rebake lighting" button.
                    return -1;
                }
            } catch { /* ignore */ }
        }

        const startedAt = (typeof performance !== 'undefined' && performance.now)
            ? performance.now()
            : Date.now();
        this.canvases.clear();
        this.canvasesForFlat.clear();
        this.rampLitCanvas = null;

        // P105 — snap each chunk polygon's seam-end edges to the matching
        // ramp polygon's near edge. The chunker emits chunks with a 2-
        // sample ribbon overlap so rendered chunks meet at seams, but
        // that sample-count extension does NOT match the ramp polygon's
        // seamDepth-based v0-v3 / v1-v2 edges. Visible on wh00p as
        // simultaneous "dark stripe at the foot of a ramp" (chunk
        // overshoots into the other layer's territory and casts a
        // spurious shadow) and "gap in the bridge shadow" (chunk
        // undershoots at a different seam, so the lit canvas has a
        // notch where the bridge should occlude).
        //
        // Fix lives here, not in the chunker, because the chunker's
        // polygons are also used for collision and per-layer rendering
        // where the visible overlap is intentional. The bake gets a
        // PRIVATELY-CORRECTED copy: for each chunk at layer L, UNION
        // with the ramp's chunk-side half + DIFFERENCE the ramp's far
        // half. The result snaps the chunk's seam edges exactly to the
        // ramp's near edges.
        const correctedExtraBoundaries = this.snapChunksToRampEdges(
            input.extraBoundariesForRender,
            input.extraLayerForRender,
            input.rampPolygons,
        );

        // E27 — bake worldRect from the ACTUAL extent of lamps + their
        // radii instead of trusting mapSize. For chunked tracks the
        // bundle's mapSize is in EDITOR units (a tiny number like
        // 1200×800) while rendered world coords run much larger after
        // scaling, so anchoring on mapSize put every lamp outside the
        // bake canvas → no light reached the road.
        let bbMinX = Infinity, bbMinY = Infinity, bbMaxX = -Infinity, bbMaxY = -Infinity;
        for (const lamp of input.streetLamps) {
            const r = lamp.radius;
            if (lamp.x - r < bbMinX) bbMinX = lamp.x - r;
            if (lamp.y - r < bbMinY) bbMinY = lamp.y - r;
            if (lamp.x + r > bbMaxX) bbMaxX = lamp.x + r;
            if (lamp.y + r > bbMaxY) bbMaxY = lamp.y + r;
        }
        for (const s of input.centerlineSamples) {
            if (s.x < bbMinX) bbMinX = s.x;
            if (s.y < bbMinY) bbMinY = s.y;
            if (s.x > bbMaxX) bbMaxX = s.x;
            if (s.y > bbMaxY) bbMaxY = s.y;
        }
        const worldRect = {
            x: bbMinX,
            y: bbMinY,
            w: Math.max(1, bbMaxX - bbMinX),
            h: Math.max(1, bbMaxY - bbMinY),
        };
        // Cap canvas to a sane size so wide worlds don't blow memory.
        const MAX_BAKE_SIDE = 2048;
        const scale = Math.min(
            LIGHTING_BAKE_RES_FACTOR,
            MAX_BAKE_SIDE / Math.max(worldRect.w, worldRect.h),
        );
        const bakeW = Math.max(1, Math.floor(worldRect.w * scale));
        const bakeH = Math.max(1, Math.floor(worldRect.h * scale));
        // Reallocate the GL helper if the canvas size needs to grow.
        if (this.gl && (this.gl.getOutputCanvas().width !== bakeW || this.gl.getOutputCanvas().height !== bakeH)) {
            this.gl.dispose();
            this.gl = null;
        }
        if (!this.gl) {
            this.gl = new PointLightGL({ width: bakeW, height: bakeH });
            if (!this.gl.isEnabled()) return -1;
        }

        // All-occluder bridge polygons keyed by layer, gathered once.
        // Uses P105's snap-corrected boundaries so the occluder's seam
        // edge exactly matches the ramp's near edge.
        const occludersByLayer = new Map<number, { vertices: [number, number][]; topZ: number }[]>();
        for (let i = 0; i < correctedExtraBoundaries.length; i++) {
            if (!input.extraBridgeOverForRender[i]) continue;
            const L = input.extraLayerForRender[i];
            const topZ = L * HEIGHT_PER_LAYER;
            const list = occludersByLayer.get(L) ?? [];
            for (const ring of correctedExtraBoundaries[i]) {
                if (ring.length < 3) continue;
                list.push({ vertices: ring.map(v => [v[0], v[1]] as [number, number]), topZ });
            }
            occludersByLayer.set(L, list);
        }

        for (const receiverLayer of input.roadLayers) {
            const receiverZ = receiverLayer * HEIGHT_PER_LAYER;
            // P079 — was `>` (skipped own-layer) which left the lamp's
            // own road dark; the only lit case was the underpass. Now
            // `>=` so a lamp on layer 1 also lights up layer 1 (its own
            // road). Per-lamp occluder filter inside PointLightGL.bake
            // already excludes same-layer or above-lamp occluders so
            // the lamp doesn't shadow itself.
            // P100 — lamps illuminate their own road and any layer below
            // (a lamp on the L=1 bridge can light the L=0 road under it,
            // subject to the occluder check inside PointLightGL).
            const lights: PointLight[] = input.streetLamps
                .filter(l => l.roadLayer >= receiverLayer)
                .map(l => ({
                    x: l.x,
                    y: l.y,
                    height: l.roadLayer * HEIGHT_PER_LAYER + l.bulbHeight,
                    radius: l.radius,
                    colorCss: l.colorCss,
                }));
            if (lights.length === 0) continue;

            const maxLampLayer = Math.max(...lights.map(l => l.height));
            const occluders: OccluderPolygon[] = [];
            for (const [L, list] of occludersByLayer) {
                const z = L * HEIGHT_PER_LAYER;
                if (z > receiverZ && z < maxLampLayer) {
                    occluders.push(...list);
                }
            }

            const baked = this.gl.bake(
                lights,
                occluders,
                receiverZ,
                worldRect,
                { width: bakeW, height: bakeH },
            );
            if (baked) {
                this.maskBakedToRoad(baked, receiverLayer, bakeW, bakeH, worldRect, input, correctedExtraBoundaries);
                this.canvases.set(receiverLayer, baked);
                // P086 — flat-composite copy with all ramps stamped out so
                // the per-layer pass can't paint inside the ramp area.
                const carved = this.cloneAndCarveRamps(baked, worldRect, bakeW, bakeH, input.rampPolygons);
                this.canvasesForFlat.set(receiverLayer, carved);
            }
        }
        this.worldRect = worldRect;

        // P087 — dedicated ramp lighting canvas. Single bake pass with
        // ALL lamps at a receiver Z that averages the layers each ramp
        // spans. Masked to the union of ramp polygons (in world coords)
        // so it only has alpha where the ramp surface is.
        if (input.rampPolygons.length > 0 && this.gl) {
            let zSum = 0, zN = 0;
            for (const r of input.rampPolygons) {
                zSum += (r.fromLayer + r.toLayer) * 0.5;
                zN++;
            }
            const rampReceiverZ = (zN > 0 ? zSum / zN : 0) * HEIGHT_PER_LAYER;
            const rampLights: PointLight[] = input.streetLamps.map(l => ({
                x: l.x,
                y: l.y,
                height: l.roadLayer * HEIGHT_PER_LAYER + l.bulbHeight,
                radius: l.radius,
                colorCss: l.colorCss,
            }));
            const baked = this.gl.bake(
                rampLights, [],
                rampReceiverZ, worldRect,
                { width: bakeW, height: bakeH },
            );
            if (baked) {
                this.maskBakedToRampPolygons(baked, bakeW, bakeH, worldRect, input.rampPolygons);
                this.rampLitCanvas = baked;
            }
        }

        const endedAt = (typeof performance !== 'undefined' && performance.now)
            ? performance.now()
            : Date.now();
        this.lastBakeMs = endedAt - startedAt;

        if (input.trackName) {
            try {
                localStorage.setItem(
                    LIGHTING_BAKE_TIME_KEY_PREFIX + input.trackName,
                    String(Math.round(this.lastBakeMs)),
                );
            } catch { /* ignore */ }
        }

        return this.lastBakeMs;
    }

    /** E25.1 — clip the baked lighting canvas to the receiver layer's road shape. */
    private maskBakedToRoad(
        baked: HTMLCanvasElement,
        layer: number,
        bakeW: number,
        bakeH: number,
        worldRect: { x: number; y: number; w: number; h: number },
        input: LightingBakeInput,
        correctedExtraBoundaries: readonly TrackBakeBoundaries[],
    ): void {
        const ctx = baked.getContext('2d');
        if (!ctx) return;
        const sx = bakeW / worldRect.w;
        const sy = bakeH / worldRect.h;
        const ox = worldRect.x;
        const oy = worldRect.y;
        const path = new Path2D();
        let any = false;
        if (layer === 0 && !input.suppressPrimary) {
            for (const ring of input.boundaries) {
                if (ring.length < 3) continue;
                path.moveTo((ring[0][0] - ox) * sx, (ring[0][1] - oy) * sy);
                for (let i = 1; i < ring.length; i++) {
                    path.lineTo((ring[i][0] - ox) * sx, (ring[i][1] - oy) * sy);
                }
                path.closePath();
                any = true;
            }
        }
        for (let i = 0; i < correctedExtraBoundaries.length; i++) {
            if (input.extraLayerForRender[i] !== layer) continue;
            for (const ring of correctedExtraBoundaries[i]) {
                if (ring.length < 3) continue;
                path.moveTo((ring[0][0] - ox) * sx, (ring[0][1] - oy) * sy);
                for (let j = 1; j < ring.length; j++) {
                    path.lineTo((ring[j][0] - ox) * sx, (ring[j][1] - oy) * sy);
                }
                path.closePath();
                any = true;
            }
        }
        if (!any) return;
        ctx.save();
        ctx.globalCompositeOperation = 'destination-in';
        ctx.fillStyle = 'rgb(0,0,0)';
        ctx.fill(path);
        ctx.restore();
    }

    /** P087 — mask `baked` to the UNION of all ramp polygons (world coords). */
    private maskBakedToRampPolygons(
        baked: HTMLCanvasElement,
        bakeW: number,
        bakeH: number,
        worldRect: { x: number; y: number; w: number; h: number },
        ramps: readonly RampPolygonInput[],
    ): void {
        const ctx = baked.getContext('2d');
        if (!ctx || ramps.length === 0) return;
        const sxScale = bakeW / worldRect.w;
        const syScale = bakeH / worldRect.h;
        const ox = worldRect.x;
        const oy = worldRect.y;
        const path = new Path2D();
        for (const ramp of ramps) {
            const p = ramp.polygon;
            if (p.length < 4) continue;
            path.moveTo((p[0][0] - ox) * sxScale, (p[0][1] - oy) * syScale);
            for (let i = 1; i < p.length; i++) {
                path.lineTo((p[i][0] - ox) * sxScale, (p[i][1] - oy) * syScale);
            }
            path.closePath();
        }
        ctx.save();
        ctx.globalCompositeOperation = 'destination-in';
        ctx.fillStyle = 'rgb(0,0,0)';
        ctx.fill(path);
        ctx.restore();
    }

    /** P086 — clone the road-masked bake and carve every ramp polygon out. */
    private cloneAndCarveRamps(
        src: HTMLCanvasElement,
        worldRect: { x: number; y: number; w: number; h: number },
        bakeW: number,
        bakeH: number,
        ramps: readonly RampPolygonInput[],
    ): HTMLCanvasElement {
        const dst = document.createElement('canvas');
        dst.width = bakeW;
        dst.height = bakeH;
        const dctx = dst.getContext('2d');
        if (!dctx) return src;
        dctx.drawImage(src, 0, 0);
        if (ramps.length === 0) return dst;
        const sxScale = bakeW / worldRect.w;
        const syScale = bakeH / worldRect.h;
        const ox = worldRect.x;
        const oy = worldRect.y;
        const path = new Path2D();
        for (const ramp of ramps) {
            const p = ramp.polygon;
            if (p.length < 4) continue;
            path.moveTo((p[0][0] - ox) * sxScale, (p[0][1] - oy) * syScale);
            for (let i = 1; i < p.length; i++) {
                path.lineTo((p[i][0] - ox) * sxScale, (p[i][1] - oy) * syScale);
            }
            path.closePath();
        }
        dctx.save();
        dctx.globalCompositeOperation = 'destination-out';
        dctx.fillStyle = 'rgb(0,0,0)';
        dctx.fill(path);
        dctx.restore();
        return dst;
    }

    public getCanvasForLayer(layer: number): HTMLCanvasElement | null {
        return this.canvases.get(layer) ?? null;
    }

    /** P086 — flat-composite copy with ramps carved out (no light inside ramp polygons). */
    public getCanvasForFlatLayer(layer: number): HTMLCanvasElement | null {
        return this.canvasesForFlat.get(layer) ?? this.canvases.get(layer) ?? null;
    }

    /** P087 — dedicated ramp lighting (lamps composited at avg-ramp Z, masked to ramp union). */
    public getRampLitCanvas(): HTMLCanvasElement | null {
        return this.rampLitCanvas;
    }

    public getLastBakeMs(): number | null {
        return this.lastBakeMs;
    }

    public getWorldRect(): { x: number; y: number; w: number; h: number } | null {
        return this.worldRect;
    }

    /**
     * Drop the GL handle + all cached canvases. Call when the track is
     * unloaded / disposed; not strictly required since GC will collect,
     * but explicit dispose frees the WebGL context promptly.
     */
    public dispose(): void {
        if (this.gl) {
            this.gl.dispose();
            this.gl = null;
        }
        this.canvases.clear();
        this.canvasesForFlat.clear();
        this.rampLitCanvas = null;
        this.lastBakeMs = null;
        this.worldRect = null;
    }

    /**
     * P105/P106 — snap-correct each chunk's lit-mask polygon so its
     * seam-end aligns exactly with the matching ramp polygon's near
     * edge (v0-v3 for fromLayer-side chunks, v1-v2 for toLayer-side).
     *
     * Approach: for each chunk-ramp pair, UNION the chunk with the
     * whole ramp (closes small undershoots) then DIFFERENCE a BOUNDED
     * kill rectangle that covers exactly the chunk's overshoot region
     * past the seam edge. The kill rectangle is sized from the ramp's
     * own width (`|v0 - v3| / 2`) and extends a few halfWidths past
     * the edge — wide enough to swallow the chunker's typical 2-sample
     * overlap, narrow enough that it doesn't touch the chunk's body
     * far from the seam.
     *
     * Earlier attempts:
     *   - P105 used `polygonClipping.difference` against just the ramp's
     *     far HALF (tiny ~24-unit rectangle) — only trimmed the inner
     *     slice of the overshoot, missed the bulk of it past the ramp
     *     polygon entirely. Bug stayed visible.
     *   - P106 first try used Sutherland-Hodgman half-plane clipping at
     *     the infinite v0-v3 / v1-v2 line — that chopped the chunk
     *     EVERYWHERE on the "wrong" side of the line, including parts
     *     far from the seam where the ribbon loops back. Caused lamp
     *     count to crash from 16/16 to 5/16 in the probe.
     *   - This version uses a BOUNDED kill rect → only affects the
     *     seam-end region, leaves the rest of the chunk alone.
     *
     * Only used internally by the bake; render and collision still see
     * the chunker's overlap-friendly polygons.
     */
    private snapChunksToRampEdges(
        extraBoundaries: readonly TrackBakeBoundaries[],
        extraLayer: readonly number[],
        ramps: readonly RampPolygonInput[],
    ): TrackBakeBoundaries[] {
        if (ramps.length === 0) return extraBoundaries.map((b) => b.map((r) => r.map((p) => [p[0], p[1]])));
        type Pair = [number, number];
        const toPair = (p: number[] | readonly number[]): Pair => [p[0], p[1]];
        // Kill rect depth/width tuning: the chunker's overshoot is
        // exactly 2 sample spacings (LayerChunker `overlap = 2`).
        // Sample spacing is typically <= halfWidth on well-resampled
        // tracks. killDepth = 2.5*halfWidth gives margin without
        // reaching the chunk's BODY far from the seam — important on
        // figure-8 layouts (wh00p) where the same chunk also runs
        // UNDER the bridge perpendicular to the tangent.
        const KILL_DEPTH_HW = 2.5;
        // Perpendicular boost: kill rect a bit wider than the ramp so
        // any width-profile variation at the seam is still covered.
        const KILL_WIDTH_BOOST_HW = 0.3;
        const result: TrackBakeBoundaries[] = [];
        for (let chunkIdx = 0; chunkIdx < extraBoundaries.length; chunkIdx++) {
            const L = extraLayer[chunkIdx];
            const rings = extraBoundaries[chunkIdx];
            if (rings.length === 0) { result.push([]); continue; }
            const ring0 = rings[0];
            let workingChunk: Pair[][][] = [[ring0.map(toPair)]];
            for (const ramp of ramps) {
                if (ramp.fromLayer === ramp.toLayer) continue;
                if (ramp.fromLayer !== L && ramp.toLayer !== L) continue;
                const p = ramp.polygon;
                if (p.length < 4) continue;
                const v0 = p[0], v1 = p[1], v2 = p[2], v3 = p[3];
                // Tangent direction = unit(midV12 - midV03), pointing
                // from the v0-v3 (low) edge toward the v1-v2 (high) edge.
                const midV03x = (v0[0] + v3[0]) / 2, midV03y = (v0[1] + v3[1]) / 2;
                const midV12x = (v1[0] + v2[0]) / 2, midV12y = (v1[1] + v2[1]) / 2;
                const dx = midV12x - midV03x, dy = midV12y - midV03y;
                const dlen = Math.hypot(dx, dy);
                if (dlen < 1e-6) continue;
                const tx = dx / dlen, ty = dy / dlen;
                // Perpendicular (in the +n direction of the ramp polygon).
                const nx = -ty, ny = tx;
                // Half-width estimate from the ramp polygon itself.
                const halfWidthEst = Math.hypot(v0[0] - v3[0], v0[1] - v3[1]) / 2;
                const killDepth = KILL_DEPTH_HW * halfWidthEst;
                const widthBoost = KILL_WIDTH_BOOST_HW * halfWidthEst;
                // Whole ramp — UNION fills small undershoots.
                const wholeRamp: Pair[] = [toPair(v0), toPair(v1), toPair(v2), toPair(v3)];
                // Kill rect: BOUNDED rectangle on the "wrong" side of
                // the seam edge, sized to cover the chunker's overshoot
                // without reaching the chunk's body.
                let kEdgeA: Pair, kEdgeB: Pair, killSign: number;
                if (ramp.toLayer === L) {
                    // Chunk owns the v1-v2 side. Kill rect lies on the
                    // -tangent side of v1-v2 (i.e., back toward v0-v3).
                    kEdgeA = toPair(v1); kEdgeB = toPair(v2); killSign = -1;
                } else {
                    // fromLayer === L; chunk owns v0-v3 side. Kill rect
                    // lies on the +tangent side of v0-v3 (toward v1-v2).
                    kEdgeA = toPair(v0); kEdgeB = toPair(v3); killSign = 1;
                }
                // Extend edge endpoints perpendicular by widthBoost so
                // the kill rect comfortably covers any chunk-width
                // variation at the seam.
                const aExt: Pair = [kEdgeA[0] + nx * widthBoost, kEdgeA[1] + ny * widthBoost];
                const bExt: Pair = [kEdgeB[0] - nx * widthBoost, kEdgeB[1] - ny * widthBoost];
                const killRect: Pair[] = [
                    aExt,
                    [aExt[0] + tx * killSign * killDepth, aExt[1] + ty * killSign * killDepth],
                    [bExt[0] + tx * killSign * killDepth, bExt[1] + ty * killSign * killDepth],
                    bExt,
                ];
                try {
                    // UNION first — fills any small undershoot at the
                    // seam by adding the whole ramp polygon to the
                    // chunk's area. THEN DIFFERENCE with the kill rect
                    // trims the entire +t-of-v0-v3 (or -t-of-v1-v2)
                    // overshoot back to exactly the seam edge. UNION
                    // alone wouldn't fix overshoot; DIFFERENCE alone
                    // wouldn't fix undershoot.
                    workingChunk = polygonClipping.union(workingChunk, [[wholeRamp]]) as Pair[][][];
                    workingChunk = polygonClipping.difference(workingChunk, [[killRect]]) as Pair[][][];
                } catch {
                    workingChunk = [[ring0.map(toPair)]];
                    break;
                }
                if (workingChunk.length === 0) {
                    workingChunk = [[ring0.map(toPair)]];
                    break;
                }
            }
            // Pick the largest outer ring (a chunk should remain one piece).
            let bestRing: Pair[] | null = null;
            let bestArea = 0;
            for (const poly of workingChunk) {
                if (poly.length === 0) continue;
                const ring = poly[0];
                let signedArea = 0;
                for (let i = 0; i < ring.length - 1; i++) {
                    signedArea += ring[i][0] * ring[i + 1][1] - ring[i + 1][0] * ring[i][1];
                }
                const area = Math.abs(signedArea) / 2;
                if (area > bestArea) { bestArea = area; bestRing = ring; }
            }
            if (bestRing && bestRing.length >= 4) {
                const last = bestRing[bestRing.length - 1];
                const first = bestRing[0];
                const dropDup = last[0] === first[0] && last[1] === first[1];
                const trimmed = dropDup ? bestRing.slice(0, -1) : bestRing;
                const open: number[][] = trimmed.map((pt) => [pt[0], pt[1]]);
                result.push([open, ...rings.slice(1).map((r) => r.map((p) => [p[0], p[1]]))]);
            } else {
                result.push(rings.map((r) => r.map((p) => [p[0], p[1]])));
            }
        }
        return result;
    }
}
