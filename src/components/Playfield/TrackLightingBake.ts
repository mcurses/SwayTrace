/**
 * Per-track lighting bake (E34.6 — extracted from Track).
 *
 * Owns:
 *  - The PointLightGL handle + its output canvas sizing
 *  - The per-receiver-layer baked canvas cache (`canvases`)
 *  - The dedicated ramp lighting canvas (`rampLitCanvas`)
 *  - World-rect bounds of the most recent bake
 *  - Last bake duration in ms (for the auto-skip gate)
 *
 * Track passes in the inputs (lamps, boundaries, ramp polygons, etc.)
 * and reads back the cached canvases via getter methods. The module
 * has no direct reference to Track itself — only the pure data shape
 * defined by `LightingBakeInput`.
 */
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

export interface LightingBakePass {
    /** 'layer 0', 'layer 1', … or 'ramps'. */
    pass: string;
    ms: number;
    width: number;
    height: number;
}

export type LightingBakeFailure = 'no-webgl2' | 'context-lost';

export interface RampPolygonInput {
    polygon: number[][];
    fromLayer: number;
    toLayer: number;
}

export class TrackLightingBake {
    private gl: PointLightGL | null = null;
    private canvases: Map<number, HTMLCanvasElement> = new Map();
    private rampLitCanvas: HTMLCanvasElement | null = null;
    private lastBakeMs: number | null = null;
    private worldRect: { x: number; y: number; w: number; h: number } | null = null;
    private lastBreakdown: LightingBakePass[] = [];
    private lastFailure: LightingBakeFailure | null = null;

    /**
     * Returns the bake duration in ms, or -1 if the bake was skipped
     * (no lamps, no GL, or auto-threshold caching kicked in).
     */
    public bake(input: LightingBakeInput): number {
        this.lastFailure = null;
        if (input.streetLamps.length === 0) {
            this.releaseCanvases();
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
        // E62.5 — the previous lighting is emptied before the new one is
        // allocated, so a rebake never holds two sets.
        this.releaseCanvases();
        this.lastBreakdown = [];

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
        // E62.5 — one GL context per bake, created at bake size and
        // released when the bake ends (see `finally`). The lighting is
        // static between bakes, so a context kept for the whole session
        // only counts against the phone's context and memory budget.
        this.gl = new PointLightGL({ width: bakeW, height: bakeH });
        const gl = this.gl;
        try {
            if (!gl.isEnabled()) {
                this.lastFailure = 'no-webgl2';
                return -1;
            }
            return this.bakePasses(gl, input, worldRect, bakeW, bakeH, startedAt);
        } finally {
            gl.dispose();
            this.gl = null;
        }
    }

    private bakePasses(
        gl: PointLightGL,
        input: LightingBakeInput,
        worldRect: { x: number; y: number; w: number; h: number },
        bakeW: number,
        bakeH: number,
        startedAt: number,
    ): number {
        const now = (): number => (typeof performance !== 'undefined' && performance.now)
            ? performance.now()
            : Date.now();
        const contextLost = (): number => {
            // A lost context renders nothing: publishing what we have would
            // show a half-lit track, and remembering the time would make
            // the next load trust a bake that never finished.
            this.releaseCanvases();
            this.lastFailure = 'context-lost';
            return -1;
        };

        // All-occluder bridge polygons keyed by layer, gathered once.
        const occludersByLayer = new Map<number, { vertices: [number, number][]; topZ: number }[]>();
        for (let i = 0; i < input.extraBoundariesForRender.length; i++) {
            if (!input.extraBridgeOverForRender[i]) continue;
            const L = input.extraLayerForRender[i];
            const topZ = L * HEIGHT_PER_LAYER;
            const list = occludersByLayer.get(L) ?? [];
            for (const ring of input.extraBoundariesForRender[i]) {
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

            const passStart = now();
            const baked = gl.bake(
                lights,
                occluders,
                receiverZ,
                worldRect,
                { width: bakeW, height: bakeH },
            );
            if (gl.isContextLost()) return contextLost();
            this.lastBreakdown.push({ pass: `layer ${receiverLayer}`, ms: now() - passStart, width: bakeW, height: bakeH });
            if (baked) {
                this.maskBakedToRoad(baked, receiverLayer, bakeW, bakeH, worldRect, input);
                this.canvases.set(receiverLayer, baked);
                // E40.3 — no separate flat-composite copy any more.
                // After E40.1 the chunk polygons end at the ramp's near
                // edge, so `maskBakedToRoad` (which masks to chunk
                // polygons) naturally excludes the ramp footprint. The
                // P086 `cloneAndCarveRamps` pass was compensating for
                // chunker overshoot; with overshoot gone, it's a no-op.
            }
        }
        this.worldRect = worldRect;

        // P087 — dedicated ramp lighting canvas. Single bake pass with
        // ALL lamps at a receiver Z that averages the layers each ramp
        // spans. Masked to the union of ramp polygons (in world coords)
        // so it only has alpha where the ramp surface is.
        if (input.rampPolygons.length > 0) {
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
            const passStart = now();
            const baked = gl.bake(
                rampLights, [],
                rampReceiverZ, worldRect,
                { width: bakeW, height: bakeH },
            );
            if (gl.isContextLost()) return contextLost();
            this.lastBreakdown.push({ pass: 'ramps', ms: now() - passStart, width: bakeW, height: bakeH });
            if (baked) {
                this.maskBakedToRampPolygons(baked, bakeW, bakeH, worldRect, input.rampPolygons);
                this.rampLitCanvas = baked;
            }
        }

        this.lastBakeMs = now() - startedAt;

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
        for (let i = 0; i < input.extraBoundariesForRender.length; i++) {
            if (input.extraLayerForRender[i] !== layer) continue;
            for (const ring of input.extraBoundariesForRender[i]) {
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

    public getCanvasForLayer(layer: number): HTMLCanvasElement | null {
        return this.canvases.get(layer) ?? null;
    }

    /**
     * E40.3 — Kept as an alias for backwards compatibility with the
     * CompositeRenderer flat-blit call. After E40.1 the chunk polygons
     * end at the ramp's near edge so the per-layer mask naturally
     * excludes the ramp footprint; this returns the same canvas as
     * `getCanvasForLayer`.
     */
    public getCanvasForFlatLayer(layer: number): HTMLCanvasElement | null {
        return this.canvases.get(layer) ?? null;
    }

    /** P087 — dedicated ramp lighting (lamps composited at avg-ramp Z, masked to ramp union). */
    public getRampLitCanvas(): HTMLCanvasElement | null {
        return this.rampLitCanvas;
    }

    /** E62.5 — time and size of every pass of the most recent bake. */
    public getLastBakeBreakdown(): readonly LightingBakePass[] {
        return this.lastBreakdown;
    }

    /** E62.5 — why the most recent bake produced nothing, or null. */
    public getLastBakeFailure(): LightingBakeFailure | null {
        return this.lastFailure;
    }

    /** Empty the cached lighting canvases so their memory is returned now, not at the next collection. */
    private releaseCanvases(): void {
        for (const c of this.canvases.values()) { c.width = 0; c.height = 0; }
        if (this.rampLitCanvas) { this.rampLitCanvas.width = 0; this.rampLitCanvas.height = 0; }
        this.canvases.clear();
        this.rampLitCanvas = null;
        this.worldRect = null;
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
        this.releaseCanvases();
        this.lastBakeMs = null;
        this.lastBreakdown = [];
    }
}
