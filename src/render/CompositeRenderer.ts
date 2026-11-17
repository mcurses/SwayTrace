/**
 * E35.4 — compositeTrack — extracted verbatim from WorldRenderer.
 *
 * compositeTrack is the big per-frame composite that walks each used
 * layer in order, paints the road canvas, mountain blobs, ramp
 * surfaces, lit-canvas multiply, street lamps, car shadow, trails,
 * collectibles, and the local player car. Pure code move (E35.4);
 * external behaviour is unchanged. `this.field` calls route to
 * `this.s.field` (a typed-`any` back-ref to WorldRenderer).
 */
import type Track from '../components/Playfield/Track';
import type Player from '../components/Player/Player';
import type { LayerTransitionController } from '../race/LayerTransitionController';
import { HEIGHT_PER_LAYER } from './geometry';
import { liveDebug } from '../debug/LiveDebugStream';
import { layerHasVisibleContent, ringAABB, visibleWorldRect, type AABB } from './layerCull';
import { GLCompositeChain } from './gl/GLCompositeChain';
import { worldPointToScreen, worldRectToScreenRect } from './gl/compositorMath';
import { blobShadowReceiversEnabled, isGLCompositeEnabled, shouldUseGLChain } from '../runtime/PerfFlags';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type WR = any;

export class CompositeRenderer {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    constructor(private wr: any) {}

    private get s(): WR {
        return this.wr as unknown as WR;
    }

    compositeTrack(ctx: CanvasRenderingContext2D, track: Track, localPlayer: Player | undefined, localPlayerLayer: number, frameStepMs: number, worldScale: number = 1, layerTransitions?: LayerTransitionController, light?: { angle: number; elevation: number }, players?: { [key: string]: Player }, collectibles?: readonly import('../collectibles/spawn').Collectible[], nightStrength: number = 0, streetLamps?: readonly import('../decor/streetLamps').StreetLamp[], overlayAtCarLayer?: (octx: CanvasRenderingContext2D) => void, splitLayer?: number): void {
        // P024 — reset diagnostics; drawShadowsForReceiver appends per call.
        this.s.lastShadowStats = [];
        const MIN_ALPHA = 0.35;
        // P034 — "glow" fade falloff. Bridge alpha is a function of the
        // SIGNED distance from the car to the nearest bridge-flagged
        // chunk polygon at the higher layer.
        //   dBridge >  GLOW_APPROACH_RADIUS  → target = 1.0 (no fade)
        //   dBridge in [-GLOW_FULL_FADE_DEPTH, GLOW_APPROACH_RADIUS] →
        //     smoothstep ramp from 1.0 toward MIN_ALPHA
        //   dBridge < -GLOW_FULL_FADE_DEPTH  → target = MIN_ALPHA
        // Think of it as a soft pink halo around the bridge — pinkness
        // strength at the car's XY = transparency of the bridge. The
        // fade STARTS before the polygon crossing so the bridge eases
        // open as you approach instead of popping when you cross under.
        const GLOW_APPROACH_RADIUS = 480;
        const GLOW_FULL_FADE_DEPTH = 60;
        const RAMP_SUPPRESS_RADIUS = 500; // distance from a transition polygon at which fade is fully active
        // P033 — time constant for the per-layer bridge-alpha EMA. Higher
        // values = softer/slower drift toward target; lower = snappier.
        // Frame-rate independent via exp(-dt/τ) so 30fps and 144fps
        // clients reach the same fraction of target after the same
        // wall-clock time.
        const SMOOTH_TAU_MS = 250;
        // E15 — perspective parallax. Drone-camera model: camera fixed at
        // height H above the track plane (layer 0). An object at layer L
        // is at distance H - L from the camera; perspective makes its
        // apparent scale = H / (H - L).
        //
        //   L=0  (track)        → factor 1.0
        //   L>0  (closer)       → factor > 1 (bridges, mountain peaks reach UP toward camera)
        //   L<0  (farther)      → factor < 1 (background scenery sinks AWAY)
        //   L→H  (at the lens)  → factor → ∞ (clamped below to MAX_FACTOR)
        //
        // Independent of player's layer: transitioning bridges doesn't
        // zoom the whole world. Asymptote on the negative side means
        // skybox feel arrives gradually (around layer -50 to -100).
        const CAMERA_HEIGHT = 20;
        const MAX_FACTOR = 10;
        const factorForLayer = (L: number) => {
            const distance = CAMERA_HEIGHT - L;
            const minDistance = CAMERA_HEIGHT / MAX_FACTOR;
            return distance < minDistance ? MAX_FACTOR : CAMERA_HEIGHT / distance;
        };

        if (!this.s.layerCanvases || this.s.layerCanvases.size === 0) {
            ctx.drawImage(this.s.trackCtx.canvas, 0, 0);
            return;
        }

        const layers = track.getUsedRenderLayers();
        // E19.3 — road layers (= those that have a per-layer canvas)
        // are physical surfaces and can RECEIVE shadows. Background
        // layers and terrain-only layers don't receive — there's no
        // physical surface there.
        const roadLayerSet = new Set<number>(track.getRoadLayers());
        const px = localPlayer?.car?.position?.x ?? null;
        const py = localPlayer?.car?.position?.y ?? null;
        const playerInOwnLayer = px !== null && py !== null
            ? track.distanceToLayerChunks(px, py, localPlayerLayer) <= 0
            : false;
        // Pivot for the parallax-scale transform = the world point that
        // the camera is currently framing at the canvas center. Using the
        // camera (not the player) keeps the transform consistent at
        // factor=1 with the legacy ctx.translate(cam.position) approach,
        // and matches what probes / spectator paths expect.
        const canvasCenterX = this.s.canvasSizeRef.width / 2;
        const canvasCenterY = this.s.canvasSizeRef.height / 2;
        const pivotX = canvasCenterX / worldScale - this.s.camera.position.x;
        const pivotY = canvasCenterY / worldScale - this.s.camera.position.y;
        this.s.lastParallaxFactor.clear();

        const debugOn = liveDebug.enabled();
        // P056 — always read performance.now() so the jitter ring (which
        // runs regardless of debug=1) has real timestamps. Cheap on
        // modern engines (~50ns); we already pay for it on most frames
        // anyway.
        const tNow = performance.now();
        const wantSnapshot = debugOn && (tNow - this.s.debugLastSnapshotMs) >= 250;
        // P056 — register the J hotkey on the first frame and ALWAYS
        // populate the ring buffer (regardless of debug=1) so a press
        // works even if the user accidentally dropped the URL param.
        // Cost is a few arithmetic ops + an object literal per frame.
        if (!this.s.jitter.isHotkeyRegistered()) this.s.jitter.setupHotkey();
        // E35.1 — assemble the per-frame jitter snapshot and hand it
        // to the diagnostic module. subX/subY (fractional remainder of
        // the raw transform origin) is the most direct wobble signal:
        // when these jump non-monotonically frame-to-frame, the world
        // translation steps in integer pixels while the camera moves
        // smoothly → visible snap.
        {
            const dtRender = this.s.jitterLastRenderT > 0 ? tNow - this.s.jitterLastRenderT : 0;
            this.s.jitterLastRenderT = tNow;
            const playerFactor = factorForLayer(localPlayerLayer);
            const kPlayer = worldScale * playerFactor;
            const rawTx = canvasCenterX - pivotX * kPlayer;
            const rawTy = canvasCenterY - pivotY * kPlayer;
            const txFloor = Math.floor(rawTx);
            const tyFloor = Math.floor(rawTy);
            this.s.jitter.capture({
                t: +tNow.toFixed(2),
                dtRender: +dtRender.toFixed(2),
                dtStep: frameStepMs,
                carX: px, carY: py,
                carA: localPlayer?.car?.angle ?? null,
                camX: this.s.camera.position.x,
                camY: this.s.camera.position.y,
                playerLayer: localPlayerLayer,
                rawTx: +rawTx.toFixed(3),
                rawTy: +rawTy.toFixed(3),
                txFloor, tyFloor,
                subX: +(rawTx - txFloor).toFixed(3),
                subY: +(rawTy - tyFloor).toFixed(3),
                worldScale,
                layerFactor: playerFactor,
            }, debugOn, tNow);
        }
        // P052 — reset mountain perf accumulator at the top of the frame.
        if (debugOn) {
            this.s.frameMtnStats.fillMs = 0;
            this.s.frameMtnStats.fillCount = 0;
            this.s.frameMtnStats.fillVerts = 0;
            this.s.frameMtnStats.fillCullable = 0;
            this.s.frameMtnStats.shadowMs = 0;
            this.s.frameMtnStats.shadowCount = 0;
            this.s.frameMtnStats.shadowVerts = 0;
            this.s.frameMtnStats.shadowCulled = 0;
            this.s.lastFrameMtnPerLayer.length = 0;
            // P053 — composite phase accumulator.
            this.s.frameCompStats.surfaceMs = 0;
            this.s.frameCompStats.rampSurfaceMs = 0;
            this.s.frameCompStats.rampShadowMs = 0;
            this.s.frameCompStats.recvShadowMs = 0;
            this.s.frameCompStats.trailMs = 0;
            this.s.frameCompStats.layerIters = 0;
            this.s.frameCompStats.layersCulled = 0;
            this.s.frameCompStats.recvLayers = 0;
            this.s.frameCompStats.rampTrailGLMs = 0;
            this.s.frameCompStats.rampTrailDrawn = 0;
            this.s.frameCompStats.rampTrailCulled = 0;
            this.s.frameCompStats.glMs = 0;
            this.s.frameCompStats.glTextureUploads = 0;
            const ub = this.s.frameCompStats.glUploadBytes;
            ub.trailTile = 0; ub.scratch = 0; ub.roadSurface = 0; ub.lighting = 0; ub.shadow = 0; ub.other = 0;
            this.s.frameCompStats.glFrames = 0;
            this.s.lastFrameCompPerLayer.length = 0;
        }
        const snapshotLayers: Array<{ L: number; alpha: number; target: number; d: number; bridgeOver: boolean }> = [];
        // P033 — EMA blend factor: k = 1 - exp(-dt / τ). Same per frame
        // for every layer; hoist outside the loop.
        const emaK = 1 - Math.exp(-frameStepMs / SMOOTH_TAU_MS);

        // P127 — group ramp AABBs by the HIGH layer (the pass that
        // paints them) so the whole-layer cull can test them per layer.
        const rampsByHi = new Map<number, { loLayer: number; aabb: AABB }[]>();
        if (layerTransitions) {
            for (const t of layerTransitions.getTransitions()) {
                if (t.fromLayer === t.toLayer) continue;
                if (t.polygon.length < 4) continue;
                const aabb = ringAABB(t.polygon);
                if (!aabb) continue;
                const lo = Math.min(t.fromLayer, t.toLayer);
                const hi = Math.max(t.fromLayer, t.toLayer);
                let list = rampsByHi.get(hi);
                if (!list) { list = []; rampsByHi.set(hi, list); }
                list.push({ loLayer: lo, aabb });
            }
        }
        const EMPTY_RAMPS: { loLayer: number; aabb: AABB }[] = [];
        const EMPTY_LAMPS: import('../decor/streetLamps').StreetLamp[] = [];
        const EMPTY_ORBS: import('../collectibles/spawn').Collectible[] = [];
        const cullCanvasW = this.s.canvasSizeRef.width;
        const cullCanvasH = this.s.canvasSizeRef.height;
        const viewForRamp = (loLayer: number) =>
            visibleWorldRect(pivotX, pivotY, cullCanvasW, cullCanvasH, worldScale * factorForLayer(loLayer));

        // S44.2 — GL composite chain. Engages on day frames when the
        // flag is on and WebGL2 works; night frames keep the Canvas2D
        // path until S44.3 ships the framebuffer lit pass. When active,
        // every pass in the loop below routes to the GL chain (direct
        // quads for canvas blits, the shared scratch for vector
        // rasterization) and the result lands on the main ctx as ONE
        // drawImage after the loop.
        if (isGLCompositeEnabled() && this.s.glChain === null && !this.s.glChainFailed) {
            this.s.glChain = new GLCompositeChain();
        }
        const glChain: GLCompositeChain | null = this.s.glChain;
        const useGL = !!glChain && shouldUseGLChain({
            flagOn: isGLCompositeEnabled(),
            supported: glChain.isSupported(),
            nightStrength,
        }) && glChain.begin(cullCanvasW, cullCanvasH);
        if (glChain && glChain.isPermanentlyUnusable()) {
            // No WebGL2 in this environment, shader failure, or
            // repeated context loss — latch so we stop re-checking
            // every frame. Transient context loss does NOT latch.
            this.s.glChainFailed = true;
            this.s.glChain = null;
        }
        let glMsT0 = 0;
        if (debugOn && useGL) glMsT0 = performance.now();

        // E46 — car-layer occlusion. The local car + ground overlay
        // (decoration shadows, drawBelow, particles, cars) is injected
        // into the per-layer loop at the first layer ABOVE the car, so
        // higher track/bridge/model layers paint OVER the car (keeping
        // their existing fade alpha → the bridge stays semi-transparent).
        // GL path: flush the below-car segment to ctx, draw the overlay,
        // then begin a fresh GL segment for the above-car layers. The
        // texture cache survives begin(), so no extra uploads.
        let carOverlayDone = false;
        let overlayMs = 0;
        // E47 — occlusion split point. Defaults to localPlayerLayer (E46);
        // on a ramp the caller passes the ramp's HIGH layer so the ramp
        // surface stays under the car in both directions. Only the car
        // overlay injection uses this; the fade gate keeps localPlayerLayer.
        const carSplitLayer = splitLayer ?? localPlayerLayer;
        const endGLSegmentToCtx = () => {
            if (!useGL) return;
            this.s.glFramesTotal++; // ungated — probe evidence the chain ran
            const out = glChain!.end();
            if (out) {
                ctx.save();
                ctx.setTransform(1, 0, 0, 1, 0, 0);
                ctx.globalAlpha = 1;
                ctx.globalCompositeOperation = 'source-over';
                ctx.drawImage(out, 0, 0);
                ctx.restore();
            }
            if (debugOn) {
                this.s.frameCompStats.glTextureUploads += glChain!.getTextureUploadsThisFrame();
                const sent = glChain!.getUploadBytesThisFrame();
                const ub = this.s.frameCompStats.glUploadBytes;
                ub.trailTile += sent.trailTile; ub.scratch += sent.scratch; ub.roadSurface += sent.roadSurface;
                ub.lighting += sent.lighting; ub.shadow += sent.shadow; ub.other += sent.other;
                this.s.frameCompStats.glFrames++;
            }
        };
        const drawCarOverlay = () => {
            ctx.globalAlpha = 1.0;
            const ot0 = debugOn ? performance.now() : 0;
            overlayAtCarLayer!(ctx);
            if (debugOn) overlayMs += performance.now() - ot0;
        };

        for (const L of layers) {
            // E46 — first layer above the car: flush below-car composite,
            // draw the car/ground overlay, start a fresh segment for the
            // layers that should occlude the car. Runs BEFORE the cull
            // check so it fires even if that above-car layer is culled.
            if (overlayAtCarLayer && !carOverlayDone && L > carSplitLayer) {
                endGLSegmentToCtx();
                drawCarOverlay();
                if (useGL) glChain!.begin(cullCanvasW, cullCanvasH);
                carOverlayDone = true;
            }
            const surface = this.s.layerCanvases.get(L);
            // surface may be null for TERRAIN-ONLY layers (no road chunks).
            // We still iterate them so mountain rings + trails paint at
            // this layer's parallax factor.
            // Compute geometric inputs once so the debug emit can see them.
            // P034 — `dL` (legacy distance to ANY chunk at L) kept for
            // the diagnostic emit but no longer drives the fade gate;
            // `dBridge` (signed distance to nearest BRIDGE-flagged chunk
            // at L) is the new driver.
            const dL = (px !== null && py !== null) ? track.distanceToLayerChunks(px, py, L) : Infinity;
            const dBridge = (px !== null && py !== null && L > localPlayerLayer)
                ? track.signedDistanceToBridgeAt(px, py, L)
                : Infinity;
            const isBridgeOverAtXY = dBridge <= 0;
            // E46 — environment fade. A model/mountain blob at L > carLayer
            // whose footprint covers the car should fade the same way a
            // bridge does (so the car shows through a model it drives
            // under). Cheap signed distance to the cached blob AABBs at
            // this layer: negative = under, positive = distance to the
            // box (drives the soft approach halo). A track with no blobs
            // at L → dBlob = Infinity → bridge behavior byte-identical.
            let dBlob = Infinity;
            if (px !== null && py !== null && L > localPlayerLayer) {
                for (const blob of track.getMountainBlobsForLayer(L)) {
                    const a = blob.aabb;
                    const ox = px < a[0] ? a[0] - px : (px > a[2] ? px - a[2] : 0);
                    const oy = py < a[1] ? a[1] - py : (py > a[3] ? py - a[3] : 0);
                    const d = (ox === 0 && oy === 0)
                        ? -Math.min(px - a[0], a[2] - px, py - a[1], a[3] - py)
                        : Math.hypot(ox, oy);
                    if (d < dBlob) dBlob = d;
                    if (dBlob <= -GLOW_FULL_FADE_DEPTH) break;
                }
            }
            const dOcclude = Math.min(dBridge, dBlob);
            // P034 — glow falloff target alpha. Active when the layer is
            // ABOVE the player AND the player is on their own layer AND
            // a bridge/model footprint exists within glow range. No hard
            // inside-polygon gate; the fade kicks in as the car approaches.
            let target = 1.0;
            if (
                L > localPlayerLayer
                && playerInOwnLayer
                && dOcclude < GLOW_APPROACH_RADIUS
            ) {
                // Map dOcclude ∈ [-GLOW_FULL_FADE_DEPTH, +GLOW_APPROACH_RADIUS]
                // → tRaw ∈ [1, 0]. Clamp at the ends.
                const denom = GLOW_APPROACH_RADIUS + GLOW_FULL_FADE_DEPTH;
                const tRaw = Math.max(0, Math.min(1, (GLOW_APPROACH_RADIUS - dOcclude) / denom));
                // Ramp-suppress: don't fade the bridge while the car is on
                // (or near) a ramp polygon that connects to this layer.
                // The car is "going up to the bridge", not "under" it.
                const dRamp = layerTransitions
                    ? layerTransitions.distanceToNearestTransitionInvolving(px!, py!, L)
                    : Infinity;
                const tRamp = Math.min(1, dRamp / RAMP_SUPPRESS_RADIUS);
                // Smoothstep on the combined blend so the curve has zero
                // derivative at the t=0 and t=1 clamp boundaries.
                const tCombined = tRaw * tRamp;
                const t = tCombined * tCombined * (3 - 2 * tCombined);
                target = 1.0 + (MIN_ALPHA - 1.0) * t;
            }
            // P033 — per-layer EMA toward `target`. Seeds at 1.0 (solid)
            // the first time a layer is touched, so initial frames don't
            // pop in from 0. Applies to BOTH gate branches so the exit
            // transition (target → 1.0) is also smoothed.
            const prevAlpha = this.s.smoothedBridgeAlpha.get(L) ?? 1.0;
            const alpha = prevAlpha + (target - prevAlpha) * emaK;
            this.s.smoothedBridgeAlpha.set(L, alpha);
            this.s.lastFrameAlpha.set(L, alpha);

            if (debugOn) {
                const prev = this.s.debugPrevAlpha.get(L);
                if (prev !== alpha) {
                    const dRampDbg = (layerTransitions && px !== null && py !== null && L > localPlayerLayer)
                        ? layerTransitions.distanceToNearestTransitionInvolving(px, py, L)
                        : null;
                    liveDebug.emit({
                        t: tNow,
                        kind: 'fadeChange',
                        layer: L,
                        from: prev ?? null,
                        to: alpha,
                        playerLayer: localPlayerLayer,
                        playerInOwnLayer,
                        pos: px !== null && py !== null ? { x: +px.toFixed(1), y: +py.toFixed(1) } : null,
                        d: Number.isFinite(dL) ? +dL.toFixed(1) : null,
                        bridgeOverAtXY: isBridgeOverAtXY,
                        dRamp: dRampDbg !== null && Number.isFinite(dRampDbg) ? +dRampDbg.toFixed(1) : null,
                    });
                    this.s.debugPrevAlpha.set(L, alpha);
                }
                if (wantSnapshot) {
                    snapshotLayers.push({ L, alpha, target, d: Number.isFinite(dL) ? +dL.toFixed(1) : Infinity, bridgeOver: isBridgeOverAtXY });
                }
            }

            // E15 follow-up — per-layer parallax transform.
            // screen = (world - pivot) * worldScale * factor + canvasCenter
            // At factor=1 this collapses to the standard camera-translate
            // (since cam.position.x === canvasCenter / worldScale - pivotX).
            const factor = factorForLayer(L);
            this.s.lastParallaxFactor.set(L, factor);
            const k = worldScale * factor;

            // P127 — whole-layer viewport cull. All fade/EMA + parallax
            // bookkeeping above still ran (so alphas stay continuous when
            // the layer scrolls back in); only the draw passes are
            // skipped. Every test reads cached extents; anything without
            // a bound forces the layer visible (conservative).
            if (!layerHasVisibleContent({
                layer: L,
                view: visibleWorldRect(pivotX, pivotY, cullCanvasW, cullCanvasH, k),
                viewForRamp,
                chunkAABB: track.getLayerChunkAABB(L),
                blobs: track.getMountainBlobsForLayer(L),
                ramps: rampsByHi.get(L) ?? EMPTY_RAMPS,
                lamps: streetLamps ?? EMPTY_LAMPS,
                nightOverlayActive: nightStrength > 0.02 && !!track.getLightingCanvasForFlat(L),
                trailBounds: this.s.trailsForLayerOrNull(L)?.getContentBounds() ?? null,
                collectibles: collectibles ?? EMPTY_ORBS,
                lightElevation: light ? light.elevation : null,
                heightPerLayer: HEIGHT_PER_LAYER,
            })) {
                if (debugOn) this.s.frameCompStats.layersCulled++;
                continue;
            }

            ctx.save();
            ctx.setTransform(
                k, 0, 0, k,
                canvasCenterX - pivotX * k,
                canvasCenterY - pivotY * k,
            );
            ctx.globalAlpha = alpha;

            // S44.2 — chain-mode helpers. `vctx(blend)` hands vector
            // passes a scratch 2D context carrying the SAME transform +
            // alpha state the 2D path sets on the main ctx; the chain
            // flushes batches at blend boundaries. `glCam` maps world
            // rects to the screen rects Canvas2D drawImage would cover.
            const glCam = { worldScale, factor, pivotX, pivotY, canvasCenterX, canvasCenterY };
            const vctx = (blend: 'source-over' | 'multiply' | 'lighter' = 'source-over'): CanvasRenderingContext2D => {
                const s = glChain!.scratchCtx(blend)!;
                s.setTransform(
                    k, 0, 0, k,
                    canvasCenterX - pivotX * k,
                    canvasCenterY - pivotY * k,
                );
                s.globalAlpha = alpha;
                s.globalCompositeOperation = 'source-over';
                return s;
            };

            // P053 — phase timers. Each `if (debugOn) tX = performance.now()`
            // pattern only fires under debug=1; production keeps a single
            // boolean check per phase.
            let sfcMs = 0, rmpMs = 0, rmpShMs = 0, shMs = 0, trlMs = 0;
            let tSurface = 0;
            if (debugOn) tSurface = performance.now();
            // S43.3 — surface canvases are content-AABB-sized; their
            // world origin replaces the old (0, 0) map alignment.
            if (surface) {
                if (useGL) {
                    glChain!.drawCanvas(
                        surface.canvas,
                        worldRectToScreenRect({
                            x: surface.originX, y: surface.originY,
                            w: surface.canvas.width, h: surface.canvas.height,
                        }, glCam),
                        alpha,
                        'source-over',
                        'roadSurface',
                    );
                } else {
                    ctx.drawImage(surface.canvas, surface.originX, surface.originY);
                }
            }
            if (debugOn) {
                sfcMs = performance.now() - tSurface;
                this.s.frameCompStats.surfaceMs += sfcMs;
            }

            // E18.4 — tilted ramp surface. Ramps span from a lower
            // layer to a higher one; per-layer canvases have the ramp
            // polygon carved out (Track.drawLayer destination-out). We
            // paint the trapezoid here in identity transform with the
            // low-side corners at `fromLayer`'s parallax factor and the
            // high-side corners at `toLayer`'s — that makes the high
            // end visually rise toward the camera. Done during the
            // HIGH layer's pass so the seam meets the high layer's
            // road immediately; the low edge already meets the low
            // layer's road because that layer was painted earlier at
            // the same low factor we use here.
            // S44.3 — in GL mode, gate each vector pass on having
            // content at this layer; an unconditional vctx() would
            // upload an EMPTY viewport-sized scratch per pass per layer
            // (probe 24 caught 13–16 uploads/frame before this gate).
            const rampsAtL = rampsByHi.get(L);
            if (layerTransitions && (!useGL || (rampsAtL && rampsAtL.length > 0))) {
                let tRmp = 0;
                if (debugOn) tRmp = performance.now();
                this.s.drawRampSurfaces(
                    useGL ? vctx() : ctx, L, factorForLayer, worldScale,
                    canvasCenterX, canvasCenterY, pivotX, pivotY,
                    alpha, layerTransitions,
                    streetLamps, nightStrength, track,
                );
                if (debugOn) {
                    rmpMs = performance.now() - tRmp;
                    this.s.frameCompStats.rampSurfaceMs += rmpMs;
                }
                // E18.5 — shadow casters projected onto the tilted ramp
                // surface, strip-subdivided so each receiver layer slice
                // gets its own (cast - receiver) offset + parallax factor.
                if (light) {
                    let tRmpSh = 0;
                    if (debugOn) tRmpSh = performance.now();
                    this.s.drawShadowsForRamps(
                        useGL ? vctx() : ctx, L, factorForLayer, worldScale,
                        canvasCenterX, canvasCenterY, pivotX, pivotY,
                        alpha, layerTransitions, track, light, players,
                    );
                    if (debugOn) {
                        rmpShMs = performance.now() - tRmpSh;
                        this.s.frameCompStats.rampShadowMs += rmpShMs;
                    }
                }
            }

            // E19.3 — proper per-receiving-layer shadow pass.
            //
            // Each road layer is a physical surface that receives
            // shadows from anything with greater layer (= height). For
            // receiver R, every caster at C > R projects its silhouette
            // offset by (C − R) × HEIGHT_PER_LAYER × light_dir.
            //
            // ALL silhouettes (across every mountain + every bridge
            // chunk) are added to ONE Path2D, filled once into an
            // off-screen "shadow mask" canvas with `source-in` against
            // the road shape → the canvas ends up with alpha=1 wherever
            // ANY shadow falls on this road, else alpha=0. drawImage
            // that with multiply + a single global alpha gives one
            // alpha contribution per pixel regardless of how many
            // casters covered it — no double-darken anywhere, and
            // shadows are clipped to the road surface (not landing on
            // empty bg space).
            if (surface && light && roadLayerSet.has(L)) {
                let tSh = 0;
                if (debugOn) tSh = performance.now();
                this.s.drawShadowsForReceiver(
                    ctx, L, k, canvasCenterX, canvasCenterY, pivotX, pivotY,
                    alpha, surface, track, light, players,
                    useGL ? glChain : null,
                    layerTransitions,
                );
                if (debugOn) {
                    shMs = performance.now() - tSh;
                    this.s.frameCompStats.recvShadowMs += shMs;
                    this.s.frameCompStats.recvLayers++;
                }
            }
            // P037 — paint metaball blobs whose layer matches L. Each
            // blob is a closed polygon (marching-squares contour of the
            // metaball iso=1 field per layer); overlapping mountains
            // merge into one organic shape, isolated ones reduce to
            // the original ellipse. Baked once per terrain change in
            // Track.setTerrainFeatures, not per frame.
            const blobs = track.getMountainBlobsForLayer(L);
            // P054 — viewport cull via cached blob.aabb + cached Path2D.
            // P052 told us 71% of blobs the fill loop touched were off-
            // screen; now we actually skip them. fillCullable was the
            // hypothetical-savings count; now it's the realised-cull
            // count, kept under the same name for log continuity.
            const mFillT0 = debugOn ? performance.now() : 0;
            let mFillCount = 0, mFillVerts = 0, mFillCull = 0;
            const lvHalfW = this.s.canvasSizeRef.width / (2 * k);
            const lvHalfH = this.s.canvasSizeRef.height / (2 * k);
            const lvMinX = pivotX - lvHalfW, lvMaxX = pivotX + lvHalfW;
            const lvMinY = pivotY - lvHalfH, lvMaxY = pivotY + lvHalfH;
            // S44.2 — mountains are vector fills; route to the chain
            // scratch in GL mode (same transform/alpha via vctx).
            // Lazy: only request the scratch when a blob actually
            // survives the cull (else an empty batch would upload).
            let mctx: CanvasRenderingContext2D | null = useGL ? null : ctx;
            // E51 — accumulate the visible blobs' silhouettes so they can RECEIVE
            // shadows (clipped re-run of the caster mask) after the fill.
            const blobClip = new Path2D();
            let blobClipHasAny = false;
            for (const blob of blobs) {
                const a = blob.aabb;
                if (a[2] < lvMinX || a[0] > lvMaxX || a[3] < lvMinY || a[1] > lvMaxY) {
                    if (debugOn) mFillCull++;
                    continue;
                }
                if (blob.polygon.length < 3) continue;
                if (mctx === null) mctx = vctx();
                const path = this.s.getOrBuildBlobPath(blob);
                mctx.fillStyle = blob.fillCss;
                mctx.fill(path);
                mctx.lineWidth = 4;
                mctx.strokeStyle = blob.strokeCss;
                mctx.stroke(path);
                blobClip.addPath(path);
                blobClipHasAny = true;
                if (debugOn) {
                    mFillCount++;
                    mFillVerts += blob.polygon.length;
                }
            }
            // E51 — mountains & props RECEIVE shadows: re-run the caster mask
            // (casters strictly above L) clipped to this layer's blob
            // silhouettes, composited onto the blobs just filled. Reuses
            // drawShadowsForReceiver; gated off on low-perf mobile (eye-candy).
            if (blobClipHasAny && light && blobShadowReceiversEnabled()) {
                this.s.drawShadowsForReceiver(
                    ctx, L, k, canvasCenterX, canvasCenterY, pivotX, pivotY,
                    alpha, surface ?? null, track, light, players,
                    useGL ? glChain : null,
                    layerTransitions,
                    blobClip,
                );
            }
            if (debugOn) {
                const ms = performance.now() - mFillT0;
                this.s.frameMtnStats.fillMs += ms;
                this.s.frameMtnStats.fillCount += mFillCount;
                this.s.frameMtnStats.fillVerts += mFillVerts;
                this.s.frameMtnStats.fillCullable += mFillCull;
                this.s.lastFrameMtnPerLayer.push({
                    L, n: mFillCount, verts: mFillVerts, cull: mFillCull, ms: +ms.toFixed(2),
                });
            }
            // E13.7 — Trails for this layer render immediately after its
            // surface so the NEXT layer's surface (when opaque) covers
            // them. When the higher layer is faded for the under-bridge
            // case, its translucent surface only partially covers the
            // lower layer's trails — desired 2.5D semantics. Trails use
            // the same parallax transform as the surface.
            // Use the non-creating accessor — composite must NOT lazy-
            // create a TiledCanvas for every layer it iterates, or terrain-
            // only layers each allocate ~280 MB of empty trail tiles.
            const trails = this.s.trailsForLayerOrNull(L);
            if (trails) {
                let tTrl = 0;
                if (debugOn) tTrl = performance.now();
                // drawTo's viewX/viewY are world coords — compute the
                // visible rect in WORLD units for this layer's factor.
                // (At factor=1: matches the legacy -cam.position.* values.)
                const halfW = this.s.canvasSizeRef.width / (2 * k);
                const halfH = this.s.canvasSizeRef.height / (2 * k);
                if (useGL) {
                    // S44.2 — tiles draw as individual GL quads; the
                    // paint listener keeps their textures dirty-flagged
                    // so unchanged tiles re-use uploads across frames.
                    trails.setTilePaintListener(this.s.glTileDirtyCb);
                    const tvMinX = pivotX - halfW, tvMaxX = pivotX + halfW;
                    const tvMinY = pivotY - halfH, tvMaxY = pivotY + halfH;
                    trails.forEachAllocatedTile((tile, ox, oy) => {
                        if (ox + tile.width < tvMinX || ox > tvMaxX
                            || oy + tile.height < tvMinY || oy > tvMaxY) return;
                        glChain!.drawCanvas(
                            tile,
                            worldRectToScreenRect({ x: ox, y: oy, w: tile.width, h: tile.height }, glCam),
                            alpha,
                            'source-over',
                            'trailTile',
                        );
                    });
                } else {
                    trails.drawTo(
                        ctx,
                        pivotX - halfW,
                        pivotY - halfH,
                        halfW * 2,
                        halfH * 2,
                    );
                }
                if (debugOn) {
                    trlMs = performance.now() - tTrl;
                    this.s.frameCompStats.trailMs += trlMs;
                }
            }

            // E24.4 — night lighting overlay. Baked at track-load
            // (Track.bakeLighting), composited per receiver layer with
            // 'screen' blend modulated by nightStrength. When
            // nightStrength is near zero this drawImage short-circuits.
            if (nightStrength > 0.02) {
                // P086 — flat composite reads the RAMP-CARVED copy so it
                // can't paint inside any ramp polygon at uniform per-layer
                // parallax. The carve happens at bake time in world space
                // (Track.cloneAndCarveRamps), so multi-ramp scenes and
                // arbitrary on-screen polygon overlap can never reintroduce
                // the leak. The unmodified lit canvas (getLightingCanvas)
                // is still used by drawRampSurfaces' UV-warp sampler so
                // the ramp surface itself stays lit.
                // The probe-only flag still routes around the carve so the
                // R3 sanity assertion can confirm the bug is detectable.
                const dbgDisableClip = typeof window !== 'undefined'
                    && (window as unknown as { __SWAYTRACE_DISABLE_RAMP_CLIP__?: boolean })
                        .__SWAYTRACE_DISABLE_RAMP_CLIP__ === true;
                const litCanvas = dbgDisableClip
                    ? track.getLightingCanvas(L)
                    : track.getLightingCanvasForFlat(L);
                if (litCanvas && useGL) {
                    // S44.3 — GL night path. The STATIC lit canvas
                    // uploads once (texture cache keyed by canvas
                    // identity — a rebake mints a new canvas and thus a
                    // new texture); the per-frame car-shadow carve and
                    // the P088 ramp carve render as destination-out
                    // fans in a viewport-sized framebuffer, which then
                    // composites with `screen` × nightStrength. No
                    // map-scale per-frame uploads.
                    const wr = track.getLightingWorldRect() ?? { x: 0, y: 0, w: track.mapSize.width, h: track.mapSize.height };
                    if (glChain!.litOverlayBegin()) {
                        glChain!.litOverlayDrawLit(litCanvas, worldRectToScreenRect(wr, glCam));
                        // Car-shadow carve (same geometry as the 2D
                        // path's applyCarShadowToLitCanvas).
                        const carves = this.s.shadowRenderer.computeCarShadowCarves(L, localPlayer, streetLamps);
                        for (const carve of carves) {
                            const screenHull = carve.hull.map((p): [number, number] => {
                                const s = worldPointToScreen(p[0], p[1], glCam);
                                return [s.x, s.y];
                            });
                            glChain!.litOverlayCarve(screenHull, carve.alpha);
                        }
                        // P088 — ramp polygons at MIXED parallax.
                        if (!dbgDisableClip && layerTransitions) {
                            for (const t of layerTransitions.getTransitions()) {
                                if (t.fromLayer === t.toLayer) continue;
                                const poly = t.polygon;
                                if (poly.length < 4) continue;
                                const lo = Math.min(t.fromLayer, t.toLayer);
                                const hi = Math.max(t.fromLayer, t.toLayer);
                                const kLoR = worldScale * factorForLayer(lo);
                                const kHiR = worldScale * factorForLayer(hi);
                                const fromIsLo = t.fromLayer === lo;
                                const kFor = (vIdx: number): number => {
                                    const isFromSide = vIdx === 0 || vIdx === 3;
                                    const onLowSide = isFromSide ? fromIsLo : !fromIsLo;
                                    return onLowSide ? kLoR : kHiR;
                                };
                                const pts: [number, number][] = [0, 1, 2, 3].map((i): [number, number] => [
                                    canvasCenterX + (poly[i][0] - pivotX) * kFor(i),
                                    canvasCenterY + (poly[i][1] - pivotY) * kFor(i),
                                ]);
                                glChain!.litOverlayCarve(pts, 1);
                            }
                        }
                        glChain!.litOverlayEnd(nightStrength);
                    }
                } else if (litCanvas) {
                    const composited = this.s.applyCarShadowToLitCanvas(
                        litCanvas, L, localPlayer, streetLamps, track,
                    );
                    const wr = track.getLightingWorldRect() ?? { x: 0, y: 0, w: track.mapSize.width, h: track.mapSize.height };
                    ctx.save();
                    // P088 — screen-space carve. The world-coords carve (P086)
                    // is at uniform L parallax, but the ramp warp uses mixed
                    // parallax per vertex. With small ramps the misalignment
                    // is sub-pixel; with rampLengthFraction → 1 the polygon
                    // grows enough that the un-carved kink shows up as a
                    // horizontal flat-light slab floating beside the tilted
                    // warp. Subtract every ramp's mixed-parallax screen
                    // polygon via evenodd clip before the drawImage so the
                    // flat lit blit physically cannot paint inside the warp
                    // footprint at any per-layer parallax.
                    if (!dbgDisableClip && layerTransitions) {
                        const transitions = layerTransitions.getTransitions();
                        if (transitions.length > 0) {
                            const cw = this.s.canvasSizeRef.width;
                            const ch = this.s.canvasSizeRef.height;
                            const clipPath = new Path2D();
                            clipPath.rect(0, 0, cw, ch);
                            let anyRamp = false;
                            for (const t of transitions) {
                                if (t.fromLayer === t.toLayer) continue;
                                const poly = t.polygon;
                                if (poly.length < 4) continue;
                                const lo = Math.min(t.fromLayer, t.toLayer);
                                const hi = Math.max(t.fromLayer, t.toLayer);
                                const kLoR = worldScale * factorForLayer(lo);
                                const kHiR = worldScale * factorForLayer(hi);
                                const fromIsLo = t.fromLayer === lo;
                                const kFor = (vIdx: number): number => {
                                    const isFromSide = vIdx === 0 || vIdx === 3;
                                    const onLowSide = isFromSide ? fromIsLo : !fromIsLo;
                                    return onLowSide ? kLoR : kHiR;
                                };
                                const sx = (i: number): number =>
                                    canvasCenterX + (poly[i][0] - pivotX) * kFor(i);
                                const sy = (i: number): number =>
                                    canvasCenterY + (poly[i][1] - pivotY) * kFor(i);
                                clipPath.moveTo(sx(0), sy(0));
                                clipPath.lineTo(sx(1), sy(1));
                                clipPath.lineTo(sx(2), sy(2));
                                clipPath.lineTo(sx(3), sy(3));
                                clipPath.closePath();
                                anyRamp = true;
                            }
                            if (anyRamp) {
                                ctx.setTransform(1, 0, 0, 1, 0, 0);
                                ctx.clip(clipPath, 'evenodd');
                                // Restore L's parallax for the blit.
                                ctx.setTransform(
                                    k, 0, 0, k,
                                    canvasCenterX - pivotX * k,
                                    canvasCenterY - pivotY * k,
                                );
                            }
                        }
                    }
                    ctx.globalCompositeOperation = 'screen';
                    ctx.globalAlpha = nightStrength;
                    ctx.drawImage(composited, wr.x, wr.y, wr.w, wr.h);
                    ctx.restore();
                }
            }
            // E25.3 — render lamps + their day shadows on THIS layer
            // (filtered by lamp.layer === L). Higher layers' road
            // surfaces paint AFTER this in the loop, naturally
            // occluding lower-layer lamps from the player on the
            // bridge.
            // S44.3 — lamp passes only touch lamps whose sprite layer
            // is L; in GL mode skip entirely when none match so no
            // empty scratch batch uploads.
            let lampsAtL = false;
            if (useGL && streetLamps) {
                for (const lamp of streetLamps) {
                    if (lamp.roadLayer + 1 === L) { lampsAtL = true; break; }
                }
            }
            if (streetLamps && streetLamps.length > 0 && (!useGL || lampsAtL)) {
                if (light) {
                    // S44.2 — day lamp shadows multiply against the
                    // composed frame. In GL mode the helper rasterizes
                    // its mask into a 'multiply'-tagged scratch (2D
                    // multiply onto transparent ≡ source), and the
                    // chain applies it as one GL multiply quad — exact.
                    // (Skipped at full night: dayFactor < 0.05 no-ops.)
                    if (!useGL || nightStrength <= 0.95) {
                        this.s.drawStreetLampShadowsAtLayer(useGL ? vctx('multiply') : ctx, streetLamps, L, light, nightStrength);
                    }
                }
                if (useGL) {
                    // S44.3 — posts batch source-over; glows batch
                    // 'lighter' so the additive light composites
                    // against the real frame (additive is associative,
                    // so accumulating glows in a transparent scratch
                    // and adding once is exact).
                    this.s.drawStreetLampsAtLayer(vctx(), streetLamps, L, nightStrength, 'posts');
                    if (nightStrength > 0.1) {
                        this.s.drawStreetLampsAtLayer(vctx('lighter'), streetLamps, L, nightStrength, 'glow');
                    }
                } else {
                    this.s.drawStreetLampsAtLayer(ctx, streetLamps, L, nightStrength);
                }
            }
            // E21.2 — render any collectibles whose layer matches L.
            // Drawn within this layer's parallax transform so the orb
            // tracks the road's perspective. After trails so the orb
            // sits visibly on top of any trail wash, before the next
            // layer's surface so any higher layer (bridge) can cover it.
            if (collectibles && collectibles.length > 0) {
                // Lazy scratch request (S44.3 empty-batch guard).
                let octx: CanvasRenderingContext2D | null = useGL ? null : ctx;
                for (const orb of collectibles) {
                    if (orb.layer !== L) continue;
                    if (octx === null) octx = vctx();
                    this.s.drawCollectibleOrb(octx, orb.x, orb.y, tNow);
                }
            }
            ctx.restore();
            if (debugOn) {
                this.s.frameCompStats.layerIters++;
                this.s.lastFrameCompPerLayer.push({
                    L,
                    sfc: +sfcMs.toFixed(2),
                    rmp: +rmpMs.toFixed(2),
                    rmpSh: +rmpShMs.toFixed(2),
                    sh: +shMs.toFixed(2),
                    trl: +trlMs.toFixed(2),
                });
            }
        }
        // S44.2 — land the GL chain (final / above-car segment) on the
        // main ctx as ONE blit.
        endGLSegmentToCtx();
        // E46 — glMs measures GL work only; subtract the injected overlay
        // (car/particle/decor draw) time so the v2-gating metric stays clean.
        if (debugOn && useGL) this.s.frameCompStats.glMs += (performance.now() - glMsT0) - overlayMs;
        // E46 — car-on-top case: no layer was above the car, so the
        // overlay never fired in the loop. Draw it now, over the full
        // composite (identical to the pre-epic "cars after composite" order).
        if (overlayAtCarLayer && !carOverlayDone) {
            drawCarOverlay();
        }
        ctx.globalAlpha = 1.0;

        if (debugOn && wantSnapshot) {
            this.s.debugLastSnapshotMs = tNow;
            liveDebug.emit({
                t: tNow,
                kind: 'frameSnapshot',
                playerLayer: localPlayerLayer,
                pos: px !== null && py !== null ? { x: +px.toFixed(1), y: +py.toFixed(1) } : null,
                vel: localPlayer?.car?.velocity
                    ? { x: +localPlayer.car.velocity.x.toFixed(2), y: +localPlayer.car.velocity.y.toFixed(2) }
                    : null,
                z: localPlayer?.car?.z ?? 0,
                playerInOwnLayer,
                layers: snapshotLayers,
                trailLayers: [...this.s.trailsLayers()],
            });
            // P024 — per-layer shadow state, piggybacked on the same
            // 250ms throttle as frameSnapshot. Lets me grep the session
            // log to see which receivers PAINT vs SKIP vs empty.
            liveDebug.emit({
                t: tNow,
                kind: 'shadowStats',
                light: light ? { angle: +light.angle.toFixed(1), elevation: +light.elevation.toFixed(3) } : null,
                shadowStrength: +this.s.frameShadowStrength.toFixed(3),
                heightPerLayer: HEIGHT_PER_LAYER,
                stats: this.s.lastShadowStats.map(s => ({
                    L: s.L,
                    state: s.skipped ? 'SKIP' : (s.added ? 'PAINT' : 'empty'),
                    s: s.hasStaticCaster ? 1 : 0,
                    d: s.hasDynamicCaster ? 1 : 0,
                    a: +s.alpha.toFixed(3),
                })),
            });
            // P052 — mountain perf snapshot for the most-recent frame.
            // `frame` = per-frame totals for the blob-fill loop in
            // compositeTrack plus the mountain contributions in
            // drawShadowsForReceiver + drawShadowsForRamps. `perLayer`
            // = the same frame's per-layer breakdown of the fill loop
            // (so I can spot hotspot layers without restructuring).
            liveDebug.emit({
                t: tNow,
                kind: 'mountainPerf',
                frame: {
                    fillMs: +this.s.frameMtnStats.fillMs.toFixed(2),
                    fillCount: this.s.frameMtnStats.fillCount,
                    fillVerts: this.s.frameMtnStats.fillVerts,
                    fillCullable: this.s.frameMtnStats.fillCullable,
                    shadowMs: +this.s.frameMtnStats.shadowMs.toFixed(2),
                    shadowCount: this.s.frameMtnStats.shadowCount,
                    shadowVerts: this.s.frameMtnStats.shadowVerts,
                    shadowCulled: this.s.frameMtnStats.shadowCulled,
                },
                perLayer: this.s.lastFrameMtnPerLayer,
            });
            // P053 — composite phase breakdown + particle pass breakdown.
            // `frame.surfaceMs` = total ctx.drawImage(layer canvas) cost
            // across all layer iterations; rampSurfaceMs / rampShadowMs /
            // recvShadowMs / trailMs follow the same pattern. Compare
            // their sum against the existing perfFrame.composite to see
            // what's unaccounted-for. `mountainFill` and `mountainShadow`
            // are duplicated here from `mountainPerf` so a single line
            // gives the full picture.
            liveDebug.emit({
                t: tNow,
                kind: 'compositeBreakdown',
                frame: {
                    surfaceMs: +this.s.frameCompStats.surfaceMs.toFixed(2),
                    rampSurfaceMs: +this.s.frameCompStats.rampSurfaceMs.toFixed(2),
                    rampShadowMs: +this.s.frameCompStats.rampShadowMs.toFixed(2),
                    recvShadowMs: +this.s.frameCompStats.recvShadowMs.toFixed(2),
                    trailMs: +this.s.frameCompStats.trailMs.toFixed(2),
                    mountainFillMs: +this.s.frameMtnStats.fillMs.toFixed(2),
                    mountainShadowMs: +this.s.frameMtnStats.shadowMs.toFixed(2),
                    rampTrailGLMs: +this.s.frameCompStats.rampTrailGLMs.toFixed(2),
                    rampTrailDrawn: this.s.frameCompStats.rampTrailDrawn,
                    rampTrailCulled: this.s.frameCompStats.rampTrailCulled,
                    glMs: +this.s.frameCompStats.glMs.toFixed(2),
                    glTextureUploads: this.s.frameCompStats.glTextureUploads,
                    glUploadBytes: { ...this.s.frameCompStats.glUploadBytes },
                    glFrames: this.s.frameCompStats.glFrames,
                    layerIters: this.s.frameCompStats.layerIters,
                    layersCulled: this.s.frameCompStats.layersCulled,
                    recvLayers: this.s.frameCompStats.recvLayers,
                },
                perLayer: this.s.lastFrameCompPerLayer,
                particles: this.s.lastParticleStats,
            });
        }
    }

}
