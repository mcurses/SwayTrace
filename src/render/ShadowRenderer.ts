/**
 * E35.1 — shadow pass — extracted verbatim from WorldRenderer.
 *
 * Owns four methods:
 *   - drawShadowsForReceiver: project mountain + bridge chunk + car
 *     silhouettes onto a receiver layer's canvas (per-layer composite).
 *   - applyCarShadowToLitCanvas: subtract a moving car-shadow polygon
 *     from each lamp's lit canvas at composite time.
 *   - drawShadowsForRamps: per-ramp dispatch wrapper.
 *   - drawShadowsForOneRamp: shadow pass against a single warp surface.
 *
 * Pure code move (E35.1). Behaviour unchanged. `this.field` calls
 * route to `this.s.field` (a typed-`any` back-ref to WorldRenderer),
 * intra-shadow method calls stay on `this`.
 */
import type Player from '../components/Player/Player';
import type Track from '../components/Playfield/Track';
import type { LayerTransitionController } from '../race/LayerTransitionController';
import { CAR_SHADOW_HEIGHT, HEIGHT_PER_LAYER } from './geometry';
import { projectShadowVertex } from './PointLightGL';
import { worldToUV } from './RampTrailGL';
import { liveDebug } from '../debug/LiveDebugStream';
import { featureBottomLayer, featureFootprintRadius, featureTopLayer } from '../editor/terrainFeatureUtil';
import { convexHull } from './convexHull';
import { rampCarShadowSweep } from './rampCarShadow';
import { carContactShadow } from './carContactShadow';
import { ShadowMask } from './ShadowMask';

// Buddy-class back-ref. Same pattern as TrackLifecycle / GameLoopDriver.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type WR = any;

export class ShadowRenderer {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    constructor(private wr: any) {}

    private get s(): WR {
        return this.wr as unknown as WR;
    }

    drawShadowsForReceiver(
        ctx: CanvasRenderingContext2D,
        L: number,
        k: number,
        canvasCenterX: number,
        canvasCenterY: number,
        pivotX: number,
        pivotY: number,
        layerAlpha: number,
        surface: import('./types').LayerSurface | null,
        track: Track,
        light: { angle: number; elevation: number },
        players?: { [key: string]: Player },
        glChain?: import('./gl/GLCompositeChain').GLCompositeChain | null,
        layerTransitions?: LayerTransitionController,
        // E51 — when set, the caster mask (casters strictly above L) is clipped
        // to this path (the union of the layer's mountain/prop silhouettes) and
        // composited onto the BLOBS instead of the road, so blobs RECEIVE
        // shadows. The mask build is identical; only the clip target differs.
        blobClipPath?: Path2D | null,
    ): void {
        // E48.2 — a car on a ramp must NOT cast onto the flat layers below
        // it here. Its only shadow is the contact shadow the per-ramp pass
        // (drawShadowsForOneRamp) draws on the tilted surface. This receiver
        // pass projects the car by its full ramp elevation
        // ((renderLayer - L) * HEIGHT_PER_LAYER), which lands a large
        // detached blob on whatever lower-layer road is visible (offset
        // grows 95→360px as the car climbs). Skip on-ramp cars; off-ramp
        // (incl. on a bridge) is unchanged.
        const carOnRamp = (car: Player['car']): boolean =>
            !!layerTransitions && layerTransitions.rampHiForPoint(car.position.x, car.position.y) !== null;
        // E21.2 — early-exit: skip the entire shadow pass if no caster
        // (mountain / bridge chunk / car) sits above L. For flat tracks
        // that's every layer, saving a fullscreen drawImage + source-in
        // fill + multiply-blend back to ctx per layer per frame.
        let hasStaticCaster = false;
        for (const f of track.getTerrainFeatures()) {
            // E45.3 — kind-generic: sliced models cast like mountains.
            if (featureTopLayer(f) > L) {
                hasStaticCaster = true;
                break;
            }
        }
        if (!hasStaticCaster) {
            const extraLayersEarly = track.getExtraLayerForRender();
            for (const cLayer of extraLayersEarly) {
                if (cLayer > L) { hasStaticCaster = true; break; }
            }
        }
        let hasDynamicCaster = false;
        if (players) {
            for (const id in players) {
                const car = players[id]?.car;
                if (!car) continue;
                if (carOnRamp(car)) continue; // E48.2 — ramp pass owns its shadow
                // E50 — the car casts a contact shadow ONLY on its own layer.
                const carLayer = car.renderLayer ?? car.layer ?? 0;
                if (carContactShadow(carLayer, L, car.z ?? 0).cast) {
                    hasDynamicCaster = true;
                    break;
                }
            }
        }
        if (!hasStaticCaster && !hasDynamicCaster) {
            // E51 — the blob-receiver pass reuses this method; don't double-push
            // per-layer stats for it (probe 29 reads lastShadowStats).
            if (!blobClipPath) {
                this.s.lastShadowStats.push({
                    L, skipped: true, hasStaticCaster, hasDynamicCaster,
                    added: false, alpha: 0,
                });
            }
            return;
        }

        // E51 — the road pass and the blob-receiver pass both run per layer; in
        // GL mode the chain keys its texture cache by source canvas, so the two
        // passes MUST use distinct canvases or the second's upload aliases the
        // first's quad (the blob shadow silently vanished in GL — the 2D path,
        // which composites by drawImage, was unaffected). Give the blob pass its
        // own canvas.
        const canvasField = blobClipPath ? 'shadowCanvasBlob' : 'shadowCanvas';
        if (!this.s[canvasField]
            || this.s[canvasField].width !== this.s.canvasSizeRef.width
            || this.s[canvasField].height !== this.s.canvasSizeRef.height
        ) {
            this.s[canvasField] = document.createElement('canvas');
            this.s[canvasField].width = this.s.canvasSizeRef.width;
            this.s[canvasField].height = this.s.canvasSizeRef.height;
        }
        const shadowCanvas = this.s[canvasField];
        const sctx = shadowCanvas.getContext('2d');
        if (!sctx) return;

        // HEIGHT_PER_LAYER is module-level (top of file). Tweak it
        // there to change mountain / bridge / car shadow length across
        // every shadow path.
        const lightAngle = light.angle * Math.PI / 180;
        const lightElevation = Math.max(0.1, Math.min(1, light.elevation));
        const sx = Math.sin(lightAngle) / lightElevation;
        const sy = -Math.cos(lightAngle) / lightElevation;

        // 1. Clear shadow canvas at identity, then switch to the L
        //    perspective transform so subsequent fills land at the
        //    correct screen position in world coords.
        sctx.setTransform(1, 0, 0, 1, 0, 0);
        sctx.globalCompositeOperation = 'source-over';
        sctx.globalAlpha = 1;
        sctx.clearRect(0, 0, shadowCanvas.width, shadowCanvas.height);
        sctx.setTransform(
            k, 0, 0, k,
            canvasCenterX - pivotX * k,
            canvasCenterY - pivotY * k,
        );
        // P031 — order: fill shadow shapes FIRST with source-over (so
        // overlaps merge to solid black), THEN clip to the road via
        // destination-in (drawing the road as source). Previously we
        // stamped the road first and used source-in, which is correct
        // but forces all shadow shapes to share one Path2D — and a
        // single Path2D containing both ellipses and polygons with
        // mismatched windings produces hole punches at their overlap
        // (nonzero fill rule cancels at overlapping opposite windings).
        sctx.fillStyle = 'rgba(0, 0, 0, 1)';

        // Visible-rect bounds for cheap culling.
        const halfWView = this.s.canvasSizeRef.width / (2 * k);
        const halfHView = this.s.canvasSizeRef.height / (2 * k);
        const viewMinX = pivotX - halfWView;
        const viewMaxX = pivotX + halfWView;
        const viewMinY = pivotY - halfHView;
        const viewMaxY = pivotY + halfHView;

        // P032 — Build fresh paths every frame, with per-caster
        // viewport AABB culling. The earlier (E21.2) cache bucketed
        // light angle to 2°, which snapped shadow position every
        // ~1.7s under the 5-min day cycle (visible as clock-hand
        // ticking). Dropping the cache restores smooth motion; the
        // cull keeps per-frame cost down by skipping casters whose
        // projected silhouettes can't reach the visible viewport.
        // E49 — monotonic-darken mask. Anchor ellipses and the car sweep are
        // each one internally-same-winding group (safe to batch in one fill).
        // Every metaball/model blob and every bridge chunk is its OWN caster
        // (pushed into `casterPaths`) so cross-caster overlaps union via
        // source-over instead of cancelling under a shared nonzero fill — the
        // old shared `polygonsPath` mixed d3-contour blobs (right-hand-rule)
        // with chunker rings (other winding), so opposite-wound overlaps holed
        // the mask → "negative shadow" lightening the under-bridge band.
        const ellipsesPath = new Path2D();
        const casterPaths: Path2D[] = [];
        const dynamicPath = new Path2D();
        let staticAdded = false;
        let added = false;

        // P040 — Per-mountain frustum-base disk. Anchors the shadow at
        // the mountain's xy (no light projection) so the chain of
        // projected blob polygons (loop below) reads as one continuous
        // teardrop instead of isolated specks. Without this anchor, a
        // peak-layer ring at layer 10 (small radius) projects 300+
        // world units away from the mountain xy and lands as a small
        // disconnected polygon — visible as scattered dark dots beyond
        // where the merged-blob shadow ends. cutRadius shrinks linearly
        // from baseRadius at L=baseL to baseRadius/4 at L=peakL, same
        // logic as the legacy ellipse path.
        for (const f of track.getTerrainFeatures()) {
            // E45.3 — kind-generic: model features anchor with their
            // footprint radius (scale/2), mountains with baseRadius.
            const peakL = featureTopLayer(f);
            const baseL = featureBottomLayer(f);
            const baseRadius = featureFootprintRadius(f);
            if (peakL <= L) continue;
            const featureSpan = peakL - baseL;
            if (featureSpan <= 0) continue;
            const maxHeight = peakL - L;
            const padX = baseRadius + Math.abs(sx) * maxHeight * HEIGHT_PER_LAYER;
            const padY = baseRadius + Math.abs(sy) * maxHeight * HEIGHT_PER_LAYER;
            if (f.x + padX < viewMinX || f.x - padX > viewMaxX) continue;
            if (f.y + padY < viewMinY || f.y - padY > viewMaxY) continue;
            const tCut = Math.max(0, Math.min(1, (L - baseL) / featureSpan));
            const cutRadius = baseRadius * (1 - 0.75 * tCut);
            if (cutRadius > 0) {
                ellipsesPath.moveTo(f.x + cutRadius, f.y);
                ellipsesPath.ellipse(f.x, f.y, cutRadius, cutRadius * 0.7, 0, 0, Math.PI * 2);
                staticAdded = true;
            }
        }

        // P039 — Mountains cast shadows from the merged metaball blob
        // polygons (P037), not per-ring ellipses. For each blob whose
        // layer > L, project its polygon by light_dir × h ×
        // HEIGHT_PER_LAYER and add to the polygons path.
        // P054 — AABB cull uses cached blob.aabb shifted by (offX,offY);
        // path append uses cached blob.path via DOMMatrix translate so
        // we never iterate the polygon's vertices per frame again.
        const mShDbg = liveDebug.enabled();
        const mShT0 = mShDbg ? performance.now() : 0;
        let mShN = 0, mShV = 0, mShC = 0;
        for (const [blobLayer, blobs] of track.getAllMountainBlobs()) {
            if (blobLayer <= L) continue;
            const h = blobLayer - L;
            const offX = sx * h * HEIGHT_PER_LAYER;
            const offY = sy * h * HEIGHT_PER_LAYER;
            for (const blob of blobs) {
                if (blob.polygon.length < 3) continue;
                const a = blob.aabb;
                const rMinX = a[0] + offX, rMaxX = a[2] + offX;
                const rMinY = a[1] + offY, rMaxY = a[3] + offY;
                if (rMaxX < viewMinX || rMinX > viewMaxX) { mShC++; continue; }
                if (rMaxY < viewMinY || rMinY > viewMaxY) { mShC++; continue; }
                const path = this.s.getOrBuildBlobPath(blob);
                // E49 — one caster per blob (its own holes render via its own
                // winding); never merged with other casters' silhouettes.
                const bp = new Path2D();
                bp.addPath(path, new DOMMatrix([1, 0, 0, 1, offX, offY]));
                casterPaths.push(bp);
                staticAdded = true;
                mShN++; mShV += blob.polygon.length;
            }
        }
        if (mShDbg) {
            this.s.frameMtnStats.shadowMs += performance.now() - mShT0;
            this.s.frameMtnStats.shadowCount += mShN;
            this.s.frameMtnStats.shadowVerts += mShV;
            this.s.frameMtnStats.shadowCulled += mShC;
        }
        // Bridge chunks at layer > L → polygons. Per-ring AABB cull
        // (computed inline so we don't iterate the ring twice).
        const extras = track.getExtraBoundariesForRender();
        const extraLayers = track.getExtraLayerForRender();
        for (let i = 0; i < extras.length; i++) {
            const cLayer = extraLayers[i] ?? 0;
            if (cLayer <= L) continue;
            const offX = sx * (cLayer - L) * HEIGHT_PER_LAYER;
            const offY = sy * (cLayer - L) * HEIGHT_PER_LAYER;
            // E49 — one caster per chunk. All of this chunk's rings (outer +
            // its own holes) go into a single Path2D so its donut renders via
            // its own winding, but it never shares a fill with a blob or
            // another chunk → no cross-caster winding cancellation.
            const chunkPath = new Path2D();
            let chunkHasRing = false;
            for (const ring of extras[i]) {
                if (ring.length < 3) continue;
                let rMinX = Infinity, rMinY = Infinity, rMaxX = -Infinity, rMaxY = -Infinity;
                for (let j = 0; j < ring.length; j++) {
                    const x = ring[j][0] + offX;
                    const y = ring[j][1] + offY;
                    if (x < rMinX) rMinX = x; if (x > rMaxX) rMaxX = x;
                    if (y < rMinY) rMinY = y; if (y > rMaxY) rMaxY = y;
                }
                if (rMaxX < viewMinX || rMinX > viewMaxX) continue;
                if (rMaxY < viewMinY || rMinY > viewMaxY) continue;
                chunkPath.moveTo(ring[0][0] + offX, ring[0][1] + offY);
                for (let j = 1; j < ring.length; j++) {
                    chunkPath.lineTo(ring[j][0] + offX, ring[j][1] + offY);
                }
                chunkPath.closePath();
                chunkHasRing = true;
            }
            if (chunkHasRing) {
                casterPaths.push(chunkPath);
                staticAdded = true;
            }
        }
        if (staticAdded) added = true;

        // Car shadows — connect wheels to projected roof.
        //
        // A car is a box from h=0 (wheels, on the road) up to
        // h=heightAboveReceiver (roof, including jump z). The shadow
        // is the projection of every horizontal slice in between —
        // visually a stretched parallelogram from wheels to projected
        // roof. Stamping N+1 rotated rectangles between offset 0 and
        // the full projection unions into that stretched silhouette
        // attached to the wheels — no detached floating ellipse.
        // E50 — the car's daytime shadow is an attached CONTACT shadow on its
        // OWN layer (a visible drop shadow that stretches with the sun via the
        // stamp sweep below), NOT a projection onto lower layers. Cars no
        // longer cast down onto the road below (a solid bridge occludes the sun
        // there, and that projection was the reported detached/displaced
        // shadow). See carContactShadow / CAR_SHADOW_HEIGHT.
        const CAR_STAMP_STEPS = 6;
        if (players) {
            for (const id in players) {
                const car = players[id]?.car;
                if (!car) continue;
                if (carOnRamp(car)) continue; // E48.2 — ramp pass owns the on-ramp car shadow
                const carLayer = car.renderLayer ?? car.layer ?? 0;
                const contact = carContactShadow(carLayer, L, car.z ?? 0);
                if (!contact.cast) continue;
                const heightUnits = contact.height;
                const maxOffX = sx * heightUnits;
                const maxOffY = sy * heightUnits;
                const w = car.carType.dimensions.width / 2;
                const len = car.carType.dimensions.length / 2;
                const cosA = Math.cos(car.angle);
                const sinA = Math.sin(car.angle);
                const baseX = car.position.x;
                const baseY = car.position.y;
                const r = Math.hypot(w, len);
                // Cull only if the whole sweep (wheels → roof) is off-screen.
                const tipX = baseX + maxOffX;
                const tipY = baseY + maxOffY;
                if (Math.max(baseX, tipX) + r < viewMinX || Math.min(baseX, tipX) - r > viewMaxX) continue;
                if (Math.max(baseY, tipY) + r < viewMinY || Math.min(baseY, tipY) - r > viewMaxY) continue;
                const corners: Array<[number, number]> = [
                    [-w, -len], [w, -len], [w, len], [-w, len],
                ];
                for (let s = 0; s <= CAR_STAMP_STEPS; s++) {
                    const t = s / CAR_STAMP_STEPS;
                    const cx = baseX + maxOffX * t;
                    const cy = baseY + maxOffY * t;
                    dynamicPath.moveTo(cx + corners[0][0] * cosA - corners[0][1] * sinA,
                                cy + corners[0][0] * sinA + corners[0][1] * cosA);
                    for (let j = 1; j < 4; j++) {
                        dynamicPath.lineTo(cx + corners[j][0] * cosA - corners[j][1] * sinA,
                                    cy + corners[j][0] * sinA + corners[j][1] * cosA);
                    }
                    dynamicPath.closePath();
                }
                added = true;
            }
        }

        if (added) {
            // E49 — ShadowMask monotonic-darken contract. Each caster is its
            // own source-over black fill: the anchor ellipses (one same-winding
            // group), then every blob and every chunk individually, then the
            // car sweep. Cross-caster overlaps union (idempotent black) instead
            // of cancelling. This generalises the P027→P031 "which paths may
            // share a fill" band-aids: NO distinct casters ever share a fill,
            // so the under-bridge "negative shadow" (a prop-on-bridge blob
            // winding-cancelling against the bridge chunk) cannot occur.
            const mask = new ShadowMask(sctx);
            mask.addCaster(ellipsesPath); // empty path → harmless no-op fill
            mask.addCasters(casterPaths); // one fill per blob / per chunk
            mask.addCaster(dynamicPath);
            // 5. Clip the shadow union to the receiver. destination-in keeps the
            //    existing destination only where the receiver covers it. sctx is
            //    still in the L-perspective transform, so both the road image
            //    (drawn at its world origin) and the blob path (world coords)
            //    land correctly.
            let clipped = false;
            if (blobClipPath) {
                // E51 — receive onto mountain/prop silhouettes.
                mask.clipToPath(blobClipPath);
                clipped = true;
            } else if (surface) {
                // S43.3 — the road mask is content-AABB-sized; draw at its
                // world origin so the clip lands where the road actually is.
                mask.clipTo(surface.canvas, surface.originX, surface.originY);
                clipped = true;
            }
            if (clipped) {
            // 6. Composite shadow mask back with multiply + a single
            //    global alpha (= shadow strength). In GL-chain mode the
            //    mask becomes a multiply quad (the mask canvas is
            //    repainted per layer, so it's always dirty); otherwise
            //    blit to the main ctx at identity as before.
            if (glChain) {
                glChain.markDirty(shadowCanvas);
                glChain.drawCanvas(
                    shadowCanvas,
                    { x: 0, y: 0, w: shadowCanvas.width, h: shadowCanvas.height },
                    0.45 * this.s.frameShadowStrength,
                    'multiply',
                    'shadow',
                );
            } else {
                ctx.save();
                ctx.setTransform(1, 0, 0, 1, 0, 0);
                ctx.globalCompositeOperation = 'multiply';
                ctx.globalAlpha = 0.45 * this.s.frameShadowStrength;
                ctx.drawImage(shadowCanvas, 0, 0);
                ctx.restore();
            }
            }
        }
        // P024 — per-layer shadow diagnostics for the debug HUD. E51 — only the
        // road pass records stats (the blob-receiver pass reuses this method).
        if (!blobClipPath) {
            this.s.lastShadowStats.push({
                L, skipped: false, hasStaticCaster, hasDynamicCaster, added,
                alpha: 0.45 * this.s.frameShadowStrength,
            });
        }

        // 6. Restore main ctx to the per-layer state the loop expects.
        ctx.setTransform(
            k, 0, 0, k,
            canvasCenterX - pivotX * k,
            canvasCenterY - pivotY * k,
        );
        ctx.globalAlpha = layerAlpha;
        ctx.globalCompositeOperation = 'source-over';
    }


    applyCarShadowToLitCanvas(
        lit: HTMLCanvasElement,
        receiverLayer: number,
        localPlayer: Player | undefined,
        streetLamps: readonly import('../decor/streetLamps').StreetLamp[] | undefined,
        track: Track,
    ): HTMLCanvasElement {
        const carves = this.computeCarShadowCarves(receiverLayer, localPlayer, streetLamps);
        if (carves.length === 0) return lit;

        if (!this.s.lampShadowScratch) {
            this.s.lampShadowScratch = document.createElement('canvas');
        }
        const scratch = this.s.lampShadowScratch;
        if (scratch.width !== lit.width) scratch.width = lit.width;
        if (scratch.height !== lit.height) scratch.height = lit.height;
        const sctx = scratch.getContext('2d');
        if (!sctx) return lit;
        sctx.clearRect(0, 0, scratch.width, scratch.height);
        sctx.drawImage(lit, 0, 0);

        const wr = track.getLightingWorldRect() ?? { x: 0, y: 0, w: track.mapSize.width, h: track.mapSize.height };
        const sx = scratch.width / wr.w;
        const sy = scratch.height / wr.h;
        const ox = wr.x;
        const oy = wr.y;

        sctx.save();
        sctx.globalCompositeOperation = 'destination-out';
        sctx.fillStyle = 'rgb(0,0,0)';
        for (const { hull, alpha } of carves) {
            sctx.globalAlpha = alpha;
            sctx.beginPath();
            sctx.moveTo((hull[0][0] - ox) * sx, (hull[0][1] - oy) * sy);
            for (let i = 1; i < hull.length; i++) {
                sctx.lineTo((hull[i][0] - ox) * sx, (hull[i][1] - oy) * sy);
            }
            sctx.closePath();
            sctx.fill();
        }
        sctx.restore();
        return scratch;
    }

    /**
     * S44.3 — the car-shadow carve GEOMETRY, shared by the Canvas2D
     * scratch carve above and the GL overlay carve (world-space convex
     * hulls + per-lamp proportional alpha). Extracted verbatim from
     * applyCarShadowToLitCanvas; see P092/P098/P100/E27.2 notes inline.
     */
    computeCarShadowCarves(
        receiverLayer: number,
        localPlayer: Player | undefined,
        streetLamps: readonly import('../decor/streetLamps').StreetLamp[] | undefined,
    ): { hull: [number, number][]; alpha: number }[] {
        if (!localPlayer || !streetLamps || streetLamps.length === 0) return [];
        const car = localPlayer.car;
        const carLayer = car.layer ?? 0;
        if (carLayer !== receiverLayer) return [];
        // P100 — a lamp illuminates this receiver iff its road plane is
        // at or above the receiver (matches the bake's filter).
        // P092 — extend the cull by the car's bounding-radius so the
        // shadow survives until the whole body exits the lit disc.
        const dims = car.carType?.dimensions;
        const carBoundingRadius = dims
            ? Math.hypot(dims.width, dims.length) * 0.5
            : 20;
        // P098 — per-lamp (1 − r²)² weight; alpha = weight / Σweights.
        const inRange: { lamp: typeof streetLamps[number]; weight: number }[] = [];
        let totalWeight = 0;
        for (const lamp of streetLamps) {
            if (lamp.roadLayer < receiverLayer) continue;
            const dx = lamp.x - car.position.x;
            const dy = lamp.y - car.position.y;
            const distSq = dx * dx + dy * dy;
            const cutoff = lamp.radius + carBoundingRadius;
            if (distSq > cutoff * cutoff) continue;
            const r = Math.min(1, Math.sqrt(distSq) / lamp.radius);
            const fall = (1 - r * r);
            const weight = fall * fall;
            inRange.push({ lamp, weight });
            totalWeight += weight;
        }
        if (inRange.length === 0 || totalWeight <= 0) return [];

        const corners = car.getCorners();
        // Car silhouette height above the receiver. Small but non-zero
        // so the projected shadow extends past the car footprint.
        const carZ = receiverLayer * HEIGHT_PER_LAYER + 8;
        const recvZ = receiverLayer * HEIGHT_PER_LAYER;
        const carves: { hull: [number, number][]; alpha: number }[] = [];
        for (const { lamp, weight } of inRange) {
            // P100 — project from the VISIBLE mast height
            // ((roadLayer + 1) × H + bulbHeight), not the physical bulb.
            const lampZ = (lamp.roadLayer + 1) * HEIGHT_PER_LAYER + lamp.bulbHeight;
            if (lampZ <= carZ) continue;
            const p0 = projectShadowVertex({ x: lamp.x, y: lamp.y, z: lampZ }, { x: corners[0].x, y: corners[0].y, z: carZ }, recvZ);
            const p1 = projectShadowVertex({ x: lamp.x, y: lamp.y, z: lampZ }, { x: corners[1].x, y: corners[1].y, z: carZ }, recvZ);
            const p2 = projectShadowVertex({ x: lamp.x, y: lamp.y, z: lampZ }, { x: corners[3].x, y: corners[3].y, z: carZ }, recvZ);
            const p3 = projectShadowVertex({ x: lamp.x, y: lamp.y, z: lampZ }, { x: corners[2].x, y: corners[2].y, z: carZ }, recvZ);
            // E27.2 — hull of (car corners ∪ projected corners) keeps
            // the shadow attached to the car body.
            const pts: [number, number][] = [
                [corners[0].x, corners[0].y],
                [corners[1].x, corners[1].y],
                [corners[3].x, corners[3].y],
                [corners[2].x, corners[2].y],
                [p0[0], p0[1]],
                [p1[0], p1[1]],
                [p2[0], p2[1]],
                [p3[0], p3[1]],
            ];
            carves.push({ hull: convexHull(pts), alpha: weight / totalWeight });
        }
        return carves;
    }


    drawShadowsForRamps(
        ctx: CanvasRenderingContext2D,
        receiverLayerL: number,
        factorForLayer: (L: number) => number,
        worldScale: number,
        canvasCenterX: number,
        canvasCenterY: number,
        pivotX: number,
        pivotY: number,
        layerAlpha: number,
        layerTransitions: LayerTransitionController,
        track: Track,
        light: { angle: number; elevation: number },
        players: { [key: string]: Player } | undefined,
    ): void {
        const transitions = layerTransitions.getTransitions();
        if (transitions.length === 0) return;
        const screenW = this.s.canvasSizeRef.width;
        const screenH = this.s.canvasSizeRef.height;
        for (const ramp of transitions) {
            if (ramp.fromLayer === ramp.toLayer) continue;
            const lo = Math.min(ramp.fromLayer, ramp.toLayer);
            const hi = Math.max(ramp.fromLayer, ramp.toLayer);
            // Run during HIGH layer's pass only (matches drawRampSurfaces).
            if (hi !== receiverLayerL) continue;
            const poly = ramp.polygon;
            if (!poly || poly.length < 4) continue;
            // Cheap screen-AABB cull: project the 4 warp corners, skip
            // the whole shadow pass if the bbox is outside the viewport.
            // Saves the entire ctx.save/clip/per-vertex-trace cost for
            // ramps the camera isn't even looking at.
            const kLo = worldScale * factorForLayer(lo);
            const kHi = worldScale * factorForLayer(hi);
            const fromIsLo = ramp.fromLayer === lo;
            const kFor = (idx: number): number => {
                const isFromSide = idx === 0 || idx === 3;
                const onLow = isFromSide ? fromIsLo : !fromIsLo;
                return onLow ? kLo : kHi;
            };
            let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
            for (let i = 0; i < 4; i++) {
                const k = kFor(i);
                const sx = canvasCenterX + (poly[i][0] - pivotX) * k;
                const sy = canvasCenterY + (poly[i][1] - pivotY) * k;
                if (sx < minX) minX = sx;
                if (sx > maxX) maxX = sx;
                if (sy < minY) minY = sy;
                if (sy > maxY) maxY = sy;
            }
            if (maxX < 0 || minX > screenW || maxY < 0 || minY > screenH) continue;

            this.drawShadowsForOneRamp(
                ctx, ramp, poly, lo, hi, factorForLayer, worldScale,
                canvasCenterX, canvasCenterY, pivotX, pivotY,
                layerAlpha, track, light, players,
            );
        }
    }


    drawShadowsForOneRamp(
        ctx: CanvasRenderingContext2D,
        ramp: { polygon: number[][]; fromLayer: number; toLayer: number },
        poly: number[][],
        lo: number,
        hi: number,
        factorForLayer: (L: number) => number,
        worldScale: number,
        canvasCenterX: number,
        canvasCenterY: number,
        pivotX: number,
        pivotY: number,
        layerAlpha: number,
        track: Track,
        light: { angle: number; elevation: number },
        players: { [key: string]: Player } | undefined,
    ): void {
        if (hi - lo <= 0) return;
        const kLo = worldScale * factorForLayer(lo);
        const kHi = worldScale * factorForLayer(hi);
        const fromIsLo = ramp.fromLayer === lo;

        // Project the four warp corners exactly like drawRampSurfaces.
        const kForCorner = (idx: number): number => {
            const isFromSide = idx === 0 || idx === 3;
            const onLowSide = isFromSide ? fromIsLo : !fromIsLo;
            return onLowSide ? kLo : kHi;
        };
        const project = (idx: number): [number, number] => {
            const k = kForCorner(idx);
            return [
                canvasCenterX + (poly[idx][0] - pivotX) * k,
                canvasCenterY + (poly[idx][1] - pivotY) * k,
            ];
        };
        const s0 = project(0); const s1 = project(1);
        const s2 = project(2); const s3 = project(3);

        // HEIGHT_PER_LAYER comes from the module-level constant; both
        // shadow paths read the same value so the physics stays
        // consistent.
        const lightAngle = light.angle * Math.PI / 180;
        const lightElevation = Math.max(0.1, Math.min(1, light.elevation));
        const lightDirX = Math.sin(lightAngle) / lightElevation;
        const lightDirY = -Math.cos(lightAngle) / lightElevation;

        // E50 — same contact-shadow height as the flat own-layer shadow, so
        // the car's shadow keeps the same character across road→ramp→bridge.
        const CAR_HEIGHT = CAR_SHADOW_HEIGHT;
        const CAR_STAMP_STEPS = 6;
        const ELLIPSE_SAMPLES = 16; // smooth enough for an unbanded shadow edge

        // World-space AABB for the warp + a worst-case-light-direction pad
        // for cheap caster culling. Anything outside this bbox can't
        // possibly project a shadow onto the warp.
        let warpMinX = Infinity, warpMinY = Infinity, warpMaxX = -Infinity, warpMaxY = -Infinity;
        for (let i = 0; i < 4; i++) {
            if (poly[i][0] < warpMinX) warpMinX = poly[i][0];
            if (poly[i][0] > warpMaxX) warpMaxX = poly[i][0];
            if (poly[i][1] < warpMinY) warpMinY = poly[i][1];
            if (poly[i][1] > warpMaxY) warpMaxY = poly[i][1];
        }

        // Linear-algebra setup for per-vertex shadow projection.
        //
        // We treat the warp polygon as a parallelogram in world (v0 + t·A
        // + s·B = P) and find each world point P's (t, s) parameters by
        // inverting the 2x2 matrix [A B]. Then we use the SAME (t, s) to
        // bilinearly interpolate the four screen corners, which matches
        // the warp's own two-triangle tessellation closely enough that
        // shadows sit on the ramp without sliding off.
        //
        // (t, s) convention:
        //   v0 → (0, 0)   v1 → (1, 0)   v2 → (1, 1)   v3 → (0, 1)
        // so t increases LOW-to-HIGH along the ramp's tangent and s
        // increases +n to −n across the road's width.
        const ax = poly[1][0] - poly[0][0];
        const ay = poly[1][1] - poly[0][1];
        const bx = poly[3][0] - poly[0][0];
        const by = poly[3][1] - poly[0][1];
        const det = ax * by - ay * bx;
        if (Math.abs(det) < 1e-6) return;
        const invDet = 1 / det;

        // receiver layer along the warp: t=0 ⇒ fromLayer, t=1 ⇒ toLayer.
        // (Handles up-ramps and down-ramps identically because we follow
        // the polygon's intrinsic v0→v1 axis, not the lo/hi labels.)
        const fromLayer = ramp.fromLayer;
        const toLayer = ramp.toLayer;
        const layerDelta = toLayer - fromLayer;
        const recvLayer = (t: number): number => fromLayer + t * layerDelta;

        // tFor: project a world point onto the warp's tangent axis to
        // get its t parameter. Used to read the receiver layer "above"
        // each caster vertex (the shadow ground height is whatever
        // the warp's surface layer is at that XY).
        const tFor = (Px: number, Py: number): number => {
            const cx = Px - poly[0][0];
            const cy = Py - poly[0][1];
            return (cx * by - cy * bx) * invDet;
        };

        // warpScreen: given a world point P, find its (t, s) on the
        // warp and bilinearly interpolate the four screen corners. The
        // returned screen position sits on the warp's tilted surface
        // exactly where the renderer would have painted P.
        const warpScreen = (Px: number, Py: number): [number, number] => {
            const cx = Px - poly[0][0];
            const cy = Py - poly[0][1];
            const t = (cx * by - cy * bx) * invDet;
            const s = (ax * cy - ay * cx) * invDet;
            const sxOut = s0[0]
                + t * (s1[0] - s0[0])
                + s * (s3[0] - s0[0])
                + t * s * ((s2[0] - s3[0]) - (s1[0] - s0[0]));
            const syOut = s0[1]
                + t * (s1[1] - s0[1])
                + s * (s3[1] - s0[1])
                + t * s * ((s2[1] - s3[1]) - (s1[1] - s0[1]));
            return [sxOut, syOut];
        };

        // Tracing helper: walk a world-space ring of vertices, project
        // each one via the per-vertex shadow physics, and add the
        // resulting screen polygon to the current path. Vertices whose
        // local cast height is non-positive (caster at-or-below the
        // ramp at that XY) get pinned to their original position via
        // h=0 — keeps the polygon valid instead of leaving holes that
        // confuse Canvas2D's even-odd fill.
        const tracePolygon = (
            ctxLocal: CanvasPath,
            vertsWorld: (i: number) => [number, number],
            count: number,
            casterLayer: number,
        ): boolean => {
            if (count < 3) return false;
            for (let i = 0; i < count; i++) {
                const v = vertsWorld(i);
                const t_v = tFor(v[0], v[1]);
                const h = Math.max(0, casterLayer - recvLayer(t_v));
                const off = h * HEIGHT_PER_LAYER;
                const wx = v[0] + lightDirX * off;
                const wy = v[1] + lightDirY * off;
                const sc = warpScreen(wx, wy);
                if (i === 0) ctxLocal.moveTo(sc[0], sc[1]);
                else ctxLocal.lineTo(sc[0], sc[1]);
            }
            ctxLocal.closePath();
            return true;
        };

        ctx.save();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        // Clip to the WHOLE warp polygon (no strips, no boundaries).
        ctx.beginPath();
        ctx.moveTo(s0[0], s0[1]);
        ctx.lineTo(s1[0], s1[1]);
        ctx.lineTo(s2[0], s2[1]);
        ctx.lineTo(s3[0], s3[1]);
        ctx.closePath();
        ctx.clip();

        // E49 — accumulate ramp-shadow casters into the monotonic-darken
        // ShadowMask, exactly like the flat receiver pass, instead of one
        // shared nonzero fill on the main ctx. Each caster (mountain disk,
        // blob, chunk, car) is traced into its OWN screen-space Path2D and
        // unioned via source-over black, so overlapping casters of differing
        // winding can never cancel into a hole on the warp surface. The single
        // multiply composite (below) is clipped to the warp by the ctx clip.
        if (!this.s.shadowCanvas
            || this.s.shadowCanvas.width !== this.s.canvasSizeRef.width
            || this.s.shadowCanvas.height !== this.s.canvasSizeRef.height
        ) {
            this.s.shadowCanvas = document.createElement('canvas');
            this.s.shadowCanvas.width = this.s.canvasSizeRef.width;
            this.s.shadowCanvas.height = this.s.canvasSizeRef.height;
        }
        const sctx = this.s.shadowCanvas.getContext('2d');
        if (!sctx) { ctx.restore(); return; }
        // Traced coords are screen-space (warpScreen), so the mask is at
        // identity. Clear any prior pass's content.
        sctx.setTransform(1, 0, 0, 1, 0, 0);
        sctx.clearRect(0, 0, this.s.shadowCanvas.width, this.s.shadowCanvas.height);
        const mask = new ShadowMask(sctx);
        let added = false;

        // ── 1. Mountains ──
        // P040 — Per-mountain frustum-base disk first, anchoring the
        // shadow at the mountain xy so projected high-layer blobs
        // (loop below) form a continuous teardrop instead of leaving
        // scattered specks past the merged blob's reach. baseL is
        // passed to tracePolygon as the caster layer so per-vertex
        // projection handles the warp tilt.
        const minRampL = Math.min(fromLayer, toLayer);
        for (const f of track.getTerrainFeatures()) {
            // E45.3 — kind-generic (see receiver loop above).
            const peakL = featureTopLayer(f);
            const baseL = featureBottomLayer(f);
            const baseRadius = featureFootprintRadius(f);
            if (peakL <= minRampL) continue;
            const featureSpan = peakL - baseL;
            if (featureSpan <= 0) continue;
            const worstHeight = (peakL - minRampL) * HEIGHT_PER_LAYER;
            const padX = baseRadius + Math.abs(lightDirX) * worstHeight;
            const padY = baseRadius + Math.abs(lightDirY) * worstHeight;
            if (f.x + padX < warpMinX || f.x - padX > warpMaxX) continue;
            if (f.y + padY < warpMinY || f.y - padY > warpMaxY) continue;
            const t_center = tFor(f.x, f.y);
            const L_recv_center = recvLayer(t_center);
            const tCut = Math.max(0, Math.min(1, (L_recv_center - baseL) / featureSpan));
            const cutRadius = baseRadius * (1 - 0.75 * tCut);
            if (cutRadius > 0) {
                const cp = new Path2D();
                if (tracePolygon(
                    cp,
                    (i) => {
                        const theta = (i / ELLIPSE_SAMPLES) * Math.PI * 2;
                        return [f.x + cutRadius * Math.cos(theta), f.y + cutRadius * Math.sin(theta) * 0.7];
                    },
                    ELLIPSE_SAMPLES,
                    baseL,
                )) { mask.addCaster(cp); added = true; }
            }
        }
        // P039 — Project each metaball blob whose layer > the ramp's
        // LOW end through `tracePolygon`. Per-vertex projection inside
        // tracePolygon does the sheer-onto-tilted-warp math (not affine,
        // so we can't reuse the cached blob.path via DOMMatrix here —
        // unlike the receiver shadow path). But we CAN skip the per-
        // frame AABB recompute by using cached blob.aabb (P054).
        const mRampDbg = liveDebug.enabled();
        const mRampT0 = mRampDbg ? performance.now() : 0;
        let mRampN = 0, mRampV = 0, mRampC = 0;
        for (const [blobLayer, blobs] of track.getAllMountainBlobs()) {
            if (blobLayer <= minRampL) continue;
            const worstH = (blobLayer - minRampL) * HEIGHT_PER_LAYER;
            const padX = Math.abs(lightDirX) * worstH;
            const padY = Math.abs(lightDirY) * worstH;
            for (const blob of blobs) {
                // P066 — use the bake-time decimated polygon for ramp
                // shadow projection. tracePolygon does per-vertex non-
                // affine projection through the tilted warp, so cost
                // scales linearly with vert count. Peak blobs were up
                // to 5500 verts; SIMPLE_TARGET caps at ~64.
                const poly = blob.simplePolygon;
                if (poly.length < 3) continue;
                const a = blob.aabb;
                if (a[2] + padX < warpMinX || a[0] - padX > warpMaxX) { mRampC++; continue; }
                if (a[3] + padY < warpMinY || a[1] - padY > warpMaxY) { mRampC++; continue; }
                const cp = new Path2D();
                if (tracePolygon(
                    cp,
                    (i) => [poly[i][0], poly[i][1]],
                    poly.length,
                    blobLayer,
                )) { mask.addCaster(cp); added = true; }
                mRampN++; mRampV += poly.length;
            }
        }
        if (mRampDbg) {
            this.s.frameMtnStats.shadowMs += performance.now() - mRampT0;
            this.s.frameMtnStats.shadowCount += mRampN;
            this.s.frameMtnStats.shadowVerts += mRampV;
            this.s.frameMtnStats.shadowCulled += mRampC;
        }

        // ── 2. Bridge / road chunks at integer layer > the lowest end
        // of the ramp. Per-vertex projection sheers the silhouette to
        // match the warp's tilt without strip seams.
        const extras = track.getExtraBoundariesForRender();
        const extraLayers = track.getExtraLayerForRender();
        const minRampLayer = Math.min(fromLayer, toLayer);
        const maxRampLayer = Math.max(fromLayer, toLayer);
        for (let ci = 0; ci < extras.length; ci++) {
            const cLayer = extraLayers[ci] ?? 0;
            // Skip any chunk at or below the ramp's HIGH end. The ramp's
            // own from/to chunks visually sit ON the warp's surface and
            // would otherwise project back onto themselves, making the
            // ramp look perpetually shadowed. Only chunks STRICTLY above
            // the ramp top (a real overpass) cast onto the warp.
            if (cLayer <= maxRampLayer) continue;
            const chunkHeight = (cLayer - minRampLayer) * HEIGHT_PER_LAYER;
            const padCx = Math.abs(lightDirX) * chunkHeight;
            const padCy = Math.abs(lightDirY) * chunkHeight;
            // E49 — one caster per chunk (all its rings) so its donut renders
            // via its own winding but it never shares a fill with another
            // chunk or a blob.
            const chunkPath = new Path2D();
            let chunkAdded = false;
            for (const ring of extras[ci]) {
                if (ring.length < 3) continue;
                // Per-ring AABB cull. A chunk polygon can be 100+
                // vertices; iterating every vertex of an off-warp chunk
                // dwarfs the cost of computing the bbox first.
                let rMinX = Infinity, rMinY = Infinity, rMaxX = -Infinity, rMaxY = -Infinity;
                for (let j = 0; j < ring.length; j++) {
                    if (ring[j][0] < rMinX) rMinX = ring[j][0];
                    if (ring[j][0] > rMaxX) rMaxX = ring[j][0];
                    if (ring[j][1] < rMinY) rMinY = ring[j][1];
                    if (ring[j][1] > rMaxY) rMaxY = ring[j][1];
                }
                if (rMaxX + padCx < warpMinX || rMinX - padCx > warpMaxX) continue;
                if (rMaxY + padCy < warpMinY || rMinY - padCy > warpMaxY) continue;
                if (tracePolygon(chunkPath, (i) => [ring[i][0], ring[i][1]], ring.length, cLayer)) chunkAdded = true;
            }
            if (chunkAdded) { mask.addCaster(chunkPath); added = true; }
        }

        // ── 3. Cars ──
        if (players) {
            for (const id in players) {
                const car = players[id]?.car;
                if (!car) continue;
                // E48 — the car rides ON the ramp surface, so its shadow
                // here is a short contact shadow (CAR_HEIGHT + jump). The
                // old (carLayer - recvLayer(tFor(carPos))) * HEIGHT_PER_LAYER
                // term blew up because tFor/recvLayer extrapolate linearly
                // outside the ramp polygon — a car on the adjacent flat road
                // (t≈-1.2) produced headHeight≈125 (a giant detached streak)
                // — and on-ramp the E47 renderLayer-vs-tFor mismatch left it
                // detached. The gate skips cars not on THIS ramp (the flat
                // receiver pass owns those).
                const carZ = Math.max(0, car.z ?? 0);
                const t_car = tFor(car.position.x, car.position.y);
                const sweep = rampCarShadowSweep(t_car, carZ, CAR_HEIGHT);
                if (sweep.skip) continue;
                const headHeight = sweep.height;
                if (headHeight <= 0) continue;
                const maxOffX = lightDirX * headHeight;
                const maxOffY = lightDirY * headHeight;
                const w = car.carType.dimensions.width / 2;
                const len = car.carType.dimensions.length / 2;
                const cosA = Math.cos(car.angle);
                const sinA = Math.sin(car.angle);
                const corners: Array<[number, number]> = [
                    [-w, -len], [w, -len], [w, len], [-w, len],
                ];
                // E50.1 — anchor the shadow to the car's ACTUAL screen position
                // (its renderLayer parallax, the exact transform WorldRenderer
                // draws the car with) instead of warpScreen. warpScreen places a
                // world point via a LINEAR bilinear blend of the ramp's lo/hi
                // corners, but the car is drawn with the NONLINEAR per-layer
                // parallax factor — mid-ramp the two diverge, so the warpScreen
                // base drifted off the car toward the high end ("origin snaps to
                // the upper layer"). Using the same factorForLayer the car
                // renderer uses puts the base exactly under the car; the active
                // ctx clip keeps the (short) contact shadow on the warp surface.
                // This also matches the flat contact shadow (E50) at the ramp
                // foot, where renderLayer ≈ lo ⇒ kCar ≈ kLo, so the shadow is
                // seamless across road→ramp.
                const carRenderLayer = car.renderLayer ?? car.layer ?? lo;
                const kCar = worldScale * factorForLayer(carRenderLayer);
                const carSX = (wx: number, wy: number): [number, number] =>
                    [canvasCenterX + (wx - pivotX) * kCar, canvasCenterY + (wy - pivotY) * kCar];
                // E49 — one caster per car: the stamp sweep (all same winding)
                // unions into a single source-over fill.
                const carPath = new Path2D();
                let carAdded = false;
                for (let s = 0; s <= CAR_STAMP_STEPS; s++) {
                    const tau = s / CAR_STAMP_STEPS;
                    const cx = car.position.x + maxOffX * tau;
                    const cy = car.position.y + maxOffY * tau;
                    const p0 = carSX(cx + corners[0][0] * cosA - corners[0][1] * sinA,
                                     cy + corners[0][0] * sinA + corners[0][1] * cosA);
                    carPath.moveTo(p0[0], p0[1]);
                    for (let i = 1; i < 4; i++) {
                        const p = carSX(cx + corners[i][0] * cosA - corners[i][1] * sinA,
                                        cy + corners[i][0] * sinA + corners[i][1] * cosA);
                        carPath.lineTo(p[0], p[1]);
                    }
                    carPath.closePath();
                    carAdded = true;
                }
                if (carAdded) { mask.addCaster(carPath); added = true; }
            }
        }

        if (added) {
            // Single multiply composite of the accumulated mask, clipped to
            // the warp by the active ctx clip. ctx is at identity here and the
            // mask is screen-space, so blit at identity. Compositing the union
            // ONCE (rather than per-caster multiply) keeps overlaps from
            // double-darkening — the mask already unioned them at full black.
            // Same shadow strength as drawShadowsForReceiver (0.45) scaled by
            // the current layer alpha (carries any bridge fade applied to the
            // HIGH chunk's pass) and the day-cycle shadow-strength modifier
            // (E21 — softer night shadows).
            ctx.globalCompositeOperation = 'multiply';
            ctx.globalAlpha = 0.45 * layerAlpha * this.s.frameShadowStrength;
            ctx.drawImage(this.s.shadowCanvas, 0, 0);
        }
        ctx.restore();
    }

}
