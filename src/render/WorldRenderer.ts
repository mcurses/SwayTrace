import Camera from "../components/Camera/Camera";
import Background from "../components/Playfield/Background";
import TiledCanvas from "../utils/TiledCanvas";
import { ParticleSystem } from "../particles/ParticleSystem";
import MiniMap from "../components/Playfield/MiniMap";
import Player from "../components/Player/Player";
import { LapCounter } from "../race/LapCounter";
import Track from "../components/Playfield/Track";
import { Dimensions } from "../utils/Utils";
import { REMOTE_INTERPOLATION_DELAY_MS } from "../net/NetworkController";
import { TrackDecoration } from "../editor/EditorState";
import { DecorationRenderer } from "./DecorationRenderer";
import { DeepBackgroundConfig, DeepBackgroundRenderer } from "./DeepBackgroundRenderer";
import { RampTrailGL, worldToUV } from "./RampTrailGL";
import { projectShadowVertex } from "./PointLightGL";
import { HEIGHT_PER_LAYER } from "./geometry";
import { liveDebug } from "../debug/LiveDebugStream";
import { LayerTransitionController } from "../race/LayerTransitionController";
import type { MountainBlob } from "../editor/mountainMetaball";

// Render remote trails slightly behind the interpolated car position so we never draw future stamps.
const REMOTE_TRAIL_LAG_MS = REMOTE_INTERPOLATION_DELAY_MS;

/**
 * E19.3 — world units per layer of vertical height. Drives the shadow
 * projection offset: a caster at layer N above the receiver projects
 * its silhouette by (N − recvLayer) × HEIGHT_PER_LAYER × light_dir.
 *
 * Bigger value = taller mountains in world-space = longer shadows for
 * the same light elevation. Originally 4 (pancake mountains); user-
 * tuned to 10. Tweak this single constant — read by both
 * drawShadowsForReceiver (per-layer canvas shadows) and
 * drawShadowsForOneRamp (warp-surface shadows), so the per-frame
 * shadow physics stays consistent across the two paths.
 */
// E34.0 — value lives in src/render/geometry.ts; imported at the
// top of this file alongside the other renderer imports.

/**
 * E27.2 — 2D convex hull via Andrew's monotone chain. Used to wrap the
 * car corners + their projected shadow corners into a single connected
 * polygon so the shadow stays attached to the car body (was: detached
 * far-end quad only).
 */
function convexHull(pts: [number, number][]): [number, number][] {
    const sorted = pts.slice().sort((a, b) => a[0] === b[0] ? a[1] - b[1] : a[0] - b[0]);
    const n = sorted.length;
    if (n < 3) return sorted;
    const cross = (o: [number, number], a: [number, number], b: [number, number]) =>
        (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    const lower: [number, number][] = [];
    for (const p of sorted) {
        while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
        lower.push(p);
    }
    const upper: [number, number][] = [];
    for (let i = n - 1; i >= 0; i--) {
        const p = sorted[i];
        while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
        upper.push(p);
    }
    lower.pop();
    upper.pop();
    return lower.concat(upper);
}

/** P024 — per-layer shadow stat exposed to the debug HUD + session log. */
export interface ShadowStat {
    L: number;
    skipped: boolean;            // true = early-exited (no caster above L)
    hasStaticCaster: boolean;
    hasDynamicCaster: boolean;
    added: boolean;              // true = path had geometry to fill
    alpha: number;               // final composite alpha (0 when skipped)
}

interface TimeDeltaPopup {
    playerId: string;
    offsetY: number;
    text: string;
    color: string;
    ageMs: number;
    durationMs: number;
    rise: number;
    scalePunch: number;
}

export interface WorldRendererDeps {
    camera: Camera;
    background: Background | null;
    trackCtx: CanvasRenderingContext2D;
    /**
     * E13.2 — lazy accessor for the per-layer trails canvases. WorldRenderer
     * uses it to route drawStamp calls by stamp.layer (creates a canvas
     * on first emit). Composite pass should use `trailsForLayerOrNull`
     * to avoid allocating per-layer canvases for layers that never get
     * a stamp (e.g. mountain-only layers).
     */
    trailsForLayer: (layer: number) => TiledCanvas;
    /** Composite-pass accessor — returns null if no trails canvas exists yet. */
    trailsForLayerOrNull: (layer: number) => TiledCanvas | null;
    /** All trails canvases currently in existence (for the per-frame render iteration). */
    trailsLayers: () => Iterable<number>;
    particleSystem: ParticleSystem;
    miniMap: MiniMap;
    ui: {
        updateScores(scores: Array<{ name: string; best: number; current: number; multiplier: number }>): void;
        updateHUD(hud: { boost: { charge: number; max: number; active: boolean }; lap: { best: number | null; last: number | null; current: number | null } }): void;
    };
    canvasSizeRef: Dimensions;
}

export interface DrawFrameArgs {
    localPlayer: Player;
    players: { [key: string]: Player };
    showCheckpoints: boolean;
    lapCounter: LapCounter | null;
    track: Track;
    worldScale: number;
    frameStepMs: number;
    trailRenderTimeMs: number;
    decorations?: TrackDecoration[];
    /** Layer the local player is currently on (E07.2 will source from car; E07.1 callers pass 0). */
    localPlayerLayer?: number;
    deepBackground?: DeepBackgroundConfig;
    /**
     * E14.6 — Used by the fade gate to suppress fade in the ramp area
     * (where the L2 chunk polygon extends past the transition seam but
     * the visual is still "on the ramp", not "under the bridge").
     */
    layerTransitions?: LayerTransitionController;
    /** E19.1 — resolved light vector for shadow rendering. */
    light?: { angle: number; elevation: number };
    /**
     * E21 — atmospheric multiply-tint painted as a fullscreen overlay
     * AFTER the world is composited but BEFORE UI. Color (r,g,b) is the
     * multiply colour (white = no-op), alpha is blend strength.
     */
    atmosphere?: { r: number; g: number; b: number; a: number };
    /**
     * E21 — global shadow strength multiplier (0..1). Day = 1.0,
     * moonlight = ~0.5, so night shadows don't dominate the cool
     * atmosphere overlay.
     */
    shadowStrength?: number;
    /** E20 — editable parallax background layers. When present, replaces legacy preset BG. */
    backgroundLayers?: import('../editor/EditorState').BackgroundLayer[];
    /** E21.2 — alive collectibles to render as glowing orbs on the road. */
    collectibles?: readonly import('../collectibles/spawn').Collectible[];
    /**
     * E24.1 — auto-placed street lamps. Rendered after cars so they
     * occlude players that pass under them; bulb glows warm at night
     * (modulated by `nightStrength`).
     */
    streetLamps?: readonly import('../decor/streetLamps').StreetLamp[];
    /** E24.4 — 0 = noon, 1 = midnight. Drives lamp bulb brightness + halo composite alpha. */
    nightStrength?: number;
    /**
     * E23.3 — current best-lap ghost pose for the local player. Null
     * when disabled, no PB exists, the lap hasn't started, or the
     * ghost has already finished its lap.
     */
    ghostFrame?: import('../race/GhostReplay').GhostFrame | null;
}

export class WorldRenderer {
    private camera: Camera;
    private background: Background | null;
    private trackCtx: CanvasRenderingContext2D;
    // E11.1: optional per-layer canvases. When present, the per-frame
    // composite iterates them and applies a step-function alpha to
    // higher-than-player layers so bridges fade only when the player is
    // geometrically under a real bridge crossing.
    private layerCanvases: Map<number, HTMLCanvasElement> | null = null;
    // E14.3 — last per-frame computed alpha per layer. Diagnostic
    // surface for AgentFacade.getLayerAlphas. Stores the SMOOTHED
    // alpha (the value actually rendered after the P033 EMA).
    private lastFrameAlpha: Map<number, number> = new Map();
    // P033 — per-layer smoothed bridge alpha. EMA toward the per-frame
    // geometric target so the bridge eases in/out instead of snapping
    // at polygon edges and gate-flip boundaries. Persisted across
    // frames; cleared on track change via setLayerCanvases.
    private smoothedBridgeAlpha: Map<number, number> = new Map();
    // Live-debug: prev alpha per layer, for change detection. Throttle
    // for frameSnapshot heartbeat (~4Hz).
    private debugPrevAlpha: Map<number, number> = new Map();
    private debugLastSnapshotMs = 0;
    // E15 follow-up — per-layer parallax factor used by compositeTrack on
    // the most recent frame. Probe surface; lets pixel-sampling tests
    // correct their target XY for the parallax-scaled rendering.
    private lastParallaxFactor: Map<number, number> = new Map();
    // E13.2 — per-layer trails accessors (provided by Game).
    private trailsForLayer: (layer: number) => TiledCanvas;
    private trailsForLayerOrNull: (layer: number) => TiledCanvas | null;
    private trailsLayers: () => Iterable<number>;
    private particleSystem: ParticleSystem;
    private frameShadowStrength: number = 1.0;
    // P024 — diagnostic snapshot of the last frame's per-layer shadow
    // state for the debug HUD. Reset at the top of every compositeTrack.
    private lastShadowStats: ShadowStat[] = [];
    // P052 — per-frame mountain perf accumulator. fill = the per-layer
    // blob fill loop in compositeTrack; shadow = the mountain-blob
    // contribution to the per-recv-layer shadow pass(es). All numbers
    // are reset at the top of compositeTrack; emitted to liveDebug at
    // 250ms beside `shadowStats`. fillCullable = blobs whose AABB sits
    // entirely outside the layer's viewport — count we'd save with a
    // cull. shadowCulled = blobs already skipped by the existing AABB
    // cull in the shadow path (= savings already realised there).
    private frameMtnStats = {
        fillMs: 0, fillCount: 0, fillVerts: 0, fillCullable: 0,
        shadowMs: 0, shadowCount: 0, shadowVerts: 0, shadowCulled: 0,
    };
    private lastFrameMtnPerLayer: Array<{ L: number; n: number; verts: number; cull: number; ms: number }> = [];
    // P053 — per-frame composite phase accumulator. Breaks the existing
    // `composite` perfFrame number into per-layer phase totals so we can
    // see WHERE the per-frame composite spike lives (P052 showed mountains
    // are only ~2-3ms of a 17-19ms composite spike — the other ~14ms is
    // unaccounted-for). All fields reset at the top of compositeTrack;
    // emitted at 250ms alongside `mountainPerf`.
    private frameCompStats = {
        surfaceMs: 0,        // ctx.drawImage(layer canvas) total
        rampSurfaceMs: 0,    // drawRampSurfaces total
        rampShadowMs: 0,     // drawShadowsForRamps total
        recvShadowMs: 0,     // drawShadowsForReceiver total (whole, not just the mountain sub-slice)
        trailMs: 0,          // per-layer trails.drawTo total
        layerIters: 0,       // # layers iterated (for sanity)
        recvLayers: 0,       // # receiver layers where shadow pass ran
        rampTrailGLMs: 0,    // E22.4 — total time inside the GL ramp-trail pass
        rampTrailDrawn: 0,   // E22.4 — # ramps actually GPU-drawn (post-cull, post-cap)
        rampTrailCulled: 0,  // E22.4 — # ramps skipped by viewport cull or max-N cap
    };
    private lastFrameCompPerLayer: Array<{ L: number; sfc: number; rmp: number; rmpSh: number; sh: number; trl: number }> = [];
    // P053 — particle pass breakdown (smoke + spark, set by ParticleSystem.draw).
    private lastParticleStats: { smokeMs: number; smokeDrawn: number; sparkMs: number; sparkDrawn: number; total: number } | null = null;
    // P056 — jitter ring buffer + 'J' hotkey. Captures per-frame timing
    // + camera + car + transform data; tapping J dumps the ring buffer
    // to live-debug as a `jitterMark` event so I can spot the frames
    // around when the user perceived the wobble. Only active under
    // debug=1. Sized at 240 entries (~4s at 60fps) — enough context
    // before/after a tap.
    private jitterRing: Array<{
        t: number; dtRender: number; dtStep: number;
        carX: number | null; carY: number | null; carA: number | null;
        camX: number; camY: number;
        playerLayer: number;
        // Raw transform origin for the player's layer (sub-pixel) and
        // the floored value actually passed to setTransform. The
        // fractional remainder (subX, subY) is the most direct jitter
        // signal: if it jumps non-monotonically frame-to-frame, the
        // world translation steps in integer pixels while the camera
        // moves smoothly → visible snap.
        rawTx: number; rawTy: number; txFloor: number; tyFloor: number;
        subX: number; subY: number;
        worldScale: number; layerFactor: number;
    }> = [];
    private jitterRingMax = 240;
    private jitterMarkCounter = 0;
    private jitterHotkeyRegistered = false;
    private jitterLastRenderT = 0;
    // P059 — continuous jitter stream. Every JITTER_STREAM_MS we flush
    // the most-recent N frames as `jitterStream`. No hotkey needed —
    // the user plays normally, the log captures every render frame,
    // we read post-hoc. Sized so we cover the full inter-flush window
    // (so frames aren't lost between flushes); kept tight so payloads
    // stay under the body limit even at high refresh rates.
    private jitterStreamLastFlushT = 0;
    private jitterStreamCounter = 0;
    private readonly JITTER_STREAM_MS = 500;
    private readonly JITTER_STREAM_FRAMES = 64;
    private jitterStreamBuf: typeof this.jitterRing = [];

    /**
     * P056 — register the 'J' hotkey once. Idempotent.
     * Accepts BOTH the layout-mapped 'j' character (e.key) AND the
     * physical KeyJ position (e.code) so Colemak/Dvorak users who
     * press the labelled J on their keyboard get the same behaviour
     * as QWERTY users who type 'j'.
     */
    private setupJitterHotkey(): void {
        if (this.jitterHotkeyRegistered || typeof window === 'undefined') return;
        this.jitterHotkeyRegistered = true;
        window.addEventListener('keydown', (e) => {
            if (e.metaKey || e.ctrlKey || e.altKey) return;
            // P091 — don't fire when typing in any input.
            const t = e.target as HTMLElement | null;
            const tag = t?.tagName;
            if (tag === 'INPUT' || tag === 'TEXTAREA' || t?.isContentEditable === true) return;
            if (e.key === 'j' || e.key === 'J' || e.code === 'KeyJ') {
                this.dumpJitterRing();
            }
        });
    }

    /**
     * P056 — emit the current ring buffer as a single `jitterMark`
     * event. Includes a monotonically increasing markId so multiple
     * taps in the same session are distinguishable.
     * Logs to console too so the user sees the press registered even
     * when liveDebug is disabled / the network write is silently
     * failing.
     */
    private dumpJitterRing(): void {
        this.jitterMarkCounter++;
        const enabled = liveDebug.enabled();
        // eslint-disable-next-line no-console
        console.log(`[jitterMark #${this.jitterMarkCounter}] ${this.jitterRing.length} frames captured · liveDebug=${enabled ? 'ON' : 'OFF'}`);
        if (this.jitterRing.length === 0) return;
        liveDebug.emit({
            t: performance.now(),
            kind: 'jitterMark',
            markId: this.jitterMarkCounter,
            framesCaptured: this.jitterRing.length,
            // Copy so the live ring keeps mutating safely.
            frames: this.jitterRing.slice(),
        });
    }

    /**
     * P054 — Lazy Path2D cache per blob. Built on first use, stored on
     * the blob itself so it lives + dies with the bake. Both fill +
     * shadow paths share the cache: whichever one fires first builds
     * it. Track.setTerrainFeatures emits fresh blob objects → fresh
     * `path` (undefined), so no manual invalidation needed.
     */
    private getOrBuildBlobPath(blob: MountainBlob): Path2D {
        if (blob.path) return blob.path;
        const path = new Path2D();
        const poly = blob.polygon;
        path.moveTo(poly[0][0], poly[0][1]);
        for (let i = 1; i < poly.length; i++) path.lineTo(poly[i][0], poly[i][1]);
        path.closePath();
        blob.path = path;
        return path;
    }
    private miniMap: MiniMap;
    private ui: WorldRendererDeps['ui'];
    private canvasSizeRef: Dimensions;
    private popups: TimeDeltaPopup[] = [];
    private readonly decorationRenderer = new DecorationRenderer();
    private readonly deepBackgroundRenderer = new DeepBackgroundRenderer();
    // E20 — sprite cache for editable background pattern layers.
    private readonly bgLayerSprites = new Map<string, HTMLImageElement>();
    // E19.3 — off-screen scratch canvas reused per layer for the
    // shadow union pass. Allocated lazily at the main canvas size.
    private shadowCanvas: HTMLCanvasElement | null = null;
    private performanceMode: 'normal' | 'fast' = 'normal';
    // E22.2 — WebGL2 textured-quad pass for perspective-correct ramp
    // trails. Lazily constructed on first ramp render so jsdom tests
    // that never enter compositeTrack don't pay for it. Self-disables
    // when WebGL2 is unavailable; the caller's drawRampSurfaces path
    // checks isEnabled() before using it.
    private rampTrailGL: RampTrailGL | null = null;
    // P084 — separate GL instance for the per-ramp lit-canvas warp.
    // Mirrors `rampTrailGL` (same class, same shader) but outputs to its
    // own canvas so we can blit trails normally and lit additively.
    private rampLightGL: RampTrailGL | null = null;
    // E25.4 — per-frame scratch canvas for the night-lighting composite
    // with runtime car shadows. Reused across frames; only resized when
    // the lit canvas dimensions change.
    private lampShadowScratch: HTMLCanvasElement | null = null;

    constructor(deps: WorldRendererDeps) {
        this.camera = deps.camera;
        this.background = deps.background;
        this.trackCtx = deps.trackCtx;
        this.trailsForLayer = deps.trailsForLayer;
        this.trailsForLayerOrNull = deps.trailsForLayerOrNull;
        this.trailsLayers = deps.trailsLayers;
        this.particleSystem = deps.particleSystem;
        this.miniMap = deps.miniMap;
        this.ui = deps.ui;
        this.canvasSizeRef = deps.canvasSizeRef;
    }

    setBackground(bg: Background): void {
        this.background = bg;
    }

    setLayerCanvases(map: Map<number, HTMLCanvasElement> | null): void {
        this.layerCanvases = map;
        // P033 — track / chunk set changed, prior fade state is for
        // different geometry. Drop it so the next frame seeds fresh.
        this.smoothedBridgeAlpha.clear();
    }

    /**
     * E14.3 — Clear per-frame alpha diagnostics. Used by visual-probe
     * harness for test isolation; production wouldn't normally call this.
     */
    resetLayerStates(): void {
        this.lastFrameAlpha.clear();
    }

    setMiniMap(mm: MiniMap): void {
        this.miniMap = mm;
    }

    setPerformanceMode(mode: 'normal' | 'fast'): void {
        this.performanceMode = mode;
    }

    addTimeDeltaPopup({ playerId, offsetY, text, color }: { playerId: string; offsetY: number; text: string; color: string }): void {
        this.popups.push({
            playerId,
            offsetY,
            text,
            color,
            ageMs: 0,
            durationMs: 1200,
            rise: 50,
            scalePunch: 1.25
        });
    }

    /**
     * E14.3 — Composite the track. Per-layer fade rule for higher-than-
     * player layers L:
     *   alpha(L) = lerp(1.0, MIN_ALPHA, t)
     *   where t = clamp(-dL / FADE_DEPTH, 0, 1)
     *   ONLY when:
     *     - L > playerLayer
     *     - car XY is inside playerLayer's polygons
     *     - car XY is inside L's polygons (dL <= 0)
     *     - L's chunk at this XY is annotated bridgeOver
     *   Otherwise alpha(L) = 1.0.
     *
     * The depth gradient (E14.5) eliminates the entry/exit flicker that
     * the pure step function had. The chunker overlaps adjacent layers'
     * polygons in a narrow band around layer-transition seams (P011), so
     * driving onto a ramp briefly placed the car inside the bridge L
     * polygon a few units past the boundary, snapping alpha 1.0 → 0.35
     * for the ~200ms before the P012 transition polygon fired.
     * Gradient-by-depth smooths that into ~0.95 at the boundary and
     * ramps to MIN_ALPHA only when the car is well inside the polygon.
     * Still purely geometric — recomputed fresh per frame, no temporal
     * smoothing, no lookahead, no per-layer state.
     *
     * Falls back to the legacy single full canvas when no per-layer
     * canvases are set (older paths / spectator).
     */
    /**
     * E20 — paint editable background layers. Each entry sits at its
     * declared perspective layer (negative integer ⇒ factor < 1 ⇒
     * scrolls slower than world motion). `solid` fills the visible
     * world rect with a colour; `pattern` tiles a sprite. Painted
     * deepest-first so a foreground bg layer overlays the deeper one.
     */
    private drawBackgroundLayers(
        ctx: CanvasRenderingContext2D,
        layers: import('../editor/EditorState').BackgroundLayer[],
        worldScale: number,
    ): void {
        // Sort ascending by layer so the most-negative (farthest) paints first.
        const visible = layers.filter(l => l.visible).slice().sort((a, b) => a.layer - b.layer);
        if (visible.length === 0) return;

        const CAMERA_HEIGHT = 20;
        const MAX_FACTOR = 10;
        const factorForLayer = (L: number) => {
            const distance = CAMERA_HEIGHT - L;
            const minDistance = CAMERA_HEIGHT / MAX_FACTOR;
            return distance < minDistance ? MAX_FACTOR : CAMERA_HEIGHT / distance;
        };

        const cs = this.canvasSizeRef;
        const cam = this.camera.position;
        const pivotX = cs.width / (2 * worldScale) - cam.x;
        const pivotY = cs.height / (2 * worldScale) - cam.y;
        const canvasCenterX = cs.width / 2;
        const canvasCenterY = cs.height / 2;

        for (const layer of visible) {
            const factor = factorForLayer(layer.layer);
            const k = worldScale * factor;
            const halfW = cs.width / (2 * k);
            const halfH = cs.height / (2 * k);
            ctx.save();
            ctx.setTransform(
                k, 0, 0, k,
                canvasCenterX - pivotX * k,
                canvasCenterY - pivotY * k,
            );
            ctx.globalAlpha = layer.alpha ?? 1;

            if (layer.kind === 'solid' && layer.color) {
                ctx.fillStyle = layer.color;
                ctx.fillRect(pivotX - halfW, pivotY - halfH, halfW * 2, halfH * 2);
            } else if (layer.kind === 'pattern' && layer.sprite) {
                const img = this.ensureBgSpriteLoaded(layer.sprite);
                if (img && img.complete && img.naturalWidth > 0) {
                    const scale = layer.tileScale ?? 1;
                    const tileW = img.naturalWidth * scale;
                    const tileH = img.naturalHeight * scale;
                    // Anchor tiles at fixed multiples of tileW in world
                    // coords. The per-layer `setTransform` above already
                    // applies the parallax — drawing at world coords gives
                    // the correct factor-scaled motion automatically.
                    // (The legacy Background.drawParallaxLayer baked the
                    // parallax INTO the tile offset because it ran without
                    // a per-layer transform; copying that pattern here
                    // would double-apply the motion.)
                    const startX = Math.floor((pivotX - halfW) / tileW) * tileW;
                    const startY = Math.floor((pivotY - halfH) / tileH) * tileH;
                    const endX = pivotX + halfW;
                    const endY = pivotY + halfH;
                    for (let x = startX; x < endX; x += tileW) {
                        for (let y = startY; y < endY; y += tileH) {
                            ctx.drawImage(img, x, y, tileW, tileH);
                        }
                    }
                }
            }

            ctx.restore();
        }
        ctx.globalAlpha = 1;
    }

    /**
     * E19.3 — render shadows received by road layer `L`.
     *
     * Steps:
     *   1. Lazy-allocate / clear the off-screen `shadowCanvas`.
     *   2. drawImage(surface) at identity so the shadow canvas now
     *      holds the road's shape (its alpha channel = road mask).
     *   3. Switch to `source-in` + the L perspective transform.
     *   4. Add every caster silhouette (mountain rings at layer > L,
     *      bridge chunks at layer > L) to one Path2D, fill once with
     *      opaque black. `source-in` clips fills to the existing road
     *      mask, and the union of subpaths in one fill avoids the
     *      per-caster double-darken.
     *   5. drawImage the shadow canvas back onto the main ctx with
     *      `multiply` + a single global alpha — one alpha contribution
     *      per shadowed pixel regardless of how many casters covered it.
     *   6. Restore main ctx state so the rest of the per-layer
     *      composite (rings, trails) continues at the correct
     *      transform + alpha.
     */
    private drawShadowsForReceiver(
        ctx: CanvasRenderingContext2D,
        L: number,
        k: number,
        canvasCenterX: number,
        canvasCenterY: number,
        pivotX: number,
        pivotY: number,
        layerAlpha: number,
        surface: HTMLCanvasElement,
        track: Track,
        light: { angle: number; elevation: number },
        players?: { [key: string]: Player },
    ): void {
        // E21.2 — early-exit: skip the entire shadow pass if no caster
        // (mountain / bridge chunk / car) sits above L. For flat tracks
        // that's every layer, saving a fullscreen drawImage + source-in
        // fill + multiply-blend back to ctx per layer per frame.
        let hasStaticCaster = false;
        for (const f of track.getTerrainFeatures()) {
            if (f.kind === 'mountain' && Math.max(f.baseLayer, f.peakLayer) > L) {
                hasStaticCaster = true;
                break;
            }
        }
        if (!hasStaticCaster) {
            const extraLayersEarly = (track as unknown as { extraLayerForRender: number[] }).extraLayerForRender;
            if (extraLayersEarly) {
                for (const cLayer of extraLayersEarly) {
                    if (cLayer > L) { hasStaticCaster = true; break; }
                }
            }
        }
        let hasDynamicCaster = false;
        if (players) {
            for (const id in players) {
                const car = players[id]?.car;
                if (!car) continue;
                const carLayer = car.layer ?? 0;
                const carZ = Math.max(0, car.z ?? 0);
                if ((carLayer - L) * HEIGHT_PER_LAYER + 1.5 + carZ > 0) {
                    hasDynamicCaster = true;
                    break;
                }
            }
        }
        if (!hasStaticCaster && !hasDynamicCaster) {
            this.lastShadowStats.push({
                L, skipped: true, hasStaticCaster, hasDynamicCaster,
                added: false, alpha: 0,
            });
            return;
        }

        if (!this.shadowCanvas
            || this.shadowCanvas.width !== this.canvasSizeRef.width
            || this.shadowCanvas.height !== this.canvasSizeRef.height
        ) {
            this.shadowCanvas = document.createElement('canvas');
            this.shadowCanvas.width = this.canvasSizeRef.width;
            this.shadowCanvas.height = this.canvasSizeRef.height;
        }
        const sctx = this.shadowCanvas.getContext('2d');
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
        sctx.clearRect(0, 0, this.shadowCanvas.width, this.shadowCanvas.height);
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
        const halfWView = this.canvasSizeRef.width / (2 * k);
        const halfHView = this.canvasSizeRef.height / (2 * k);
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
        const ellipsesPath = new Path2D();
        const polygonsPath = new Path2D();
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
            if (f.kind !== 'mountain') continue;
            const peakL = Math.max(f.baseLayer, f.peakLayer);
            const baseL = Math.min(f.baseLayer, f.peakLayer);
            if (peakL <= L) continue;
            const featureSpan = peakL - baseL;
            if (featureSpan <= 0) continue;
            const maxHeight = peakL - L;
            const padX = f.baseRadius + Math.abs(sx) * maxHeight * HEIGHT_PER_LAYER;
            const padY = f.baseRadius + Math.abs(sy) * maxHeight * HEIGHT_PER_LAYER;
            if (f.x + padX < viewMinX || f.x - padX > viewMaxX) continue;
            if (f.y + padY < viewMinY || f.y - padY > viewMaxY) continue;
            const tCut = Math.max(0, Math.min(1, (L - baseL) / featureSpan));
            const cutRadius = f.baseRadius * (1 - 0.75 * tCut);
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
                const path = this.getOrBuildBlobPath(blob);
                polygonsPath.addPath(path, new DOMMatrix([1, 0, 0, 1, offX, offY]));
                staticAdded = true;
                mShN++; mShV += blob.polygon.length;
            }
        }
        if (mShDbg) {
            this.frameMtnStats.shadowMs += performance.now() - mShT0;
            this.frameMtnStats.shadowCount += mShN;
            this.frameMtnStats.shadowVerts += mShV;
            this.frameMtnStats.shadowCulled += mShC;
        }
        // Bridge chunks at layer > L → polygons. Per-ring AABB cull
        // (computed inline so we don't iterate the ring twice).
        const extras = track.getExtraBoundariesForRender();
        const extraLayers = (track as unknown as { extraLayerForRender: number[] }).extraLayerForRender;
        for (let i = 0; i < extras.length; i++) {
            const cLayer = extraLayers?.[i] ?? 0;
            if (cLayer <= L) continue;
            const offX = sx * (cLayer - L) * HEIGHT_PER_LAYER;
            const offY = sy * (cLayer - L) * HEIGHT_PER_LAYER;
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
                polygonsPath.moveTo(ring[0][0] + offX, ring[0][1] + offY);
                for (let j = 1; j < ring.length; j++) {
                    polygonsPath.lineTo(ring[j][0] + offX, ring[j][1] + offY);
                }
                polygonsPath.closePath();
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
        // E19.3 — physical car-roof height in world units. With
        // HEIGHT_PER_LAYER = 10, 1.5 puts the car at ~15% of a layer,
        // so a 4-layer mountain (40 units) is ~26× taller than the
        // car — gives a car-shadow length of ~15 units at elev=0.1
        // (about 1/5 of car length), anchored near the wheels.
        const CAR_HEIGHT = 1.5;
        const CAR_STAMP_STEPS = 6;
        if (players) {
            for (const id in players) {
                const car = players[id]?.car;
                if (!car) continue;
                const carLayer = car.layer ?? 0;
                const carZ = Math.max(0, car.z ?? 0);
                const heightUnits = (carLayer - L) * HEIGHT_PER_LAYER + CAR_HEIGHT + carZ;
                if (heightUnits <= 0) continue;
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
            // P031 — three source-over fills (ellipses, polygons, cars).
            // Each Path2D has internally consistent winding so nonzero
            // fill produces solid black per shape; overlapping black
            // pixels stay black under source-over (idempotent). The
            // earlier "one combined Path2D" approach (P027) put
            // mountain ellipses and bridge polygons under the same
            // nonzero fill — opposite windings cancelled at their
            // overlap, leaving visible "hole punch" gaps in the shadow.
            sctx.globalCompositeOperation = 'source-over';
            sctx.fill(ellipsesPath);
            sctx.fill(polygonsPath);
            sctx.fill(dynamicPath);
            // 5. Clip the shadow union to the road shape. destination-in
            //    keeps the existing destination only where the new shape
            //    (the road mask) covers it.
            sctx.globalCompositeOperation = 'destination-in';
            sctx.drawImage(surface, 0, 0);
            // 6. Composite shadow mask back to main ctx with multiply
            //    + a single global alpha (= shadow strength). Reset
            //    transform on main ctx briefly so the drawImage is 1:1.
            ctx.save();
            ctx.setTransform(1, 0, 0, 1, 0, 0);
            ctx.globalCompositeOperation = 'multiply';
            ctx.globalAlpha = 0.45 * this.frameShadowStrength;
            ctx.drawImage(this.shadowCanvas, 0, 0);
            ctx.restore();
        }
        // P024 — per-layer shadow diagnostics for the debug HUD.
        this.lastShadowStats.push({
            L, skipped: false, hasStaticCaster, hasDynamicCaster, added,
            alpha: 0.45 * this.frameShadowStrength,
        });

        // 6. Restore main ctx to the per-layer state the loop expects.
        ctx.setTransform(
            k, 0, 0, k,
            canvasCenterX - pivotX * k,
            canvasCenterY - pivotY * k,
        );
        ctx.globalAlpha = layerAlpha;
        ctx.globalCompositeOperation = 'source-over';
    }

    /**
     * E18.4 — paint the perspective-warped trapezoid for every transition
     * whose `toLayer === receiverLayer`. Low-side corners (v0, v3) use
     * `fromLayer`'s parallax factor; high-side corners (v1, v2) use
     * `toLayer`'s. Two-triangle tessellation approximates the projective
     * warp (Canvas2D only does affine, so a single setTransform can't
     * handle a non-parallelogram quad). The ramp polygon was carved out
     * of both adjacent per-layer canvases at build time, so no double-
     * paint at the seam.
     *
     * Caller passes the receiver layer's identity ctx (the L-specific
     * setTransform was just set up by compositeTrack). We escape to
     * identity for the trapezoid, then restore the L-transform for
     * subsequent ring/trail painting.
     */
    /**
     * E23.3 — draw the best-lap ghost as a translucent silhouette of
     * the local player's car at the ghost frame's pose. Reuses the
     * same fillRect geometry as `Car.render` so the silhouette
     * matches the live car shape exactly; alpha is fixed at 0.45 and
     * the stroke is bumped to 3 px for outline contrast on busy
     * backgrounds.
     *
     * Called from `drawFrame` inside the local player's parallax
     * transform; the ghost ALWAYS draws at the local car's
     * renderLayer perspective so it scales with the player as they
     * climb ramps. (It's the player's own past run, not a separate
     * physical car — keeping it on the player's viewing plane is the
     * least surprising thing.)
     */
    private drawGhost(
        ctx: CanvasRenderingContext2D,
        ghostFrame: import('../race/GhostReplay').GhostFrame,
        car: import('../components/Car/Car').default,
    ): void {
        ctx.save();
        ctx.globalAlpha = 0.45;
        ctx.translate(ghostFrame.x, ghostFrame.y);
        ctx.rotate(ghostFrame.angle);
        const w = car.carType.dimensions.width;
        const l = car.carType.dimensions.length;
        ctx.fillStyle = car.color.toCSS();
        ctx.fillRect(-w / 2, -l / 2, w, l);
        ctx.lineWidth = 3;
        ctx.strokeStyle = 'rgba(0, 0, 0, 0.9)';
        ctx.strokeRect(-w / 2, -l / 2, w, l);
        ctx.restore();
    }

    /**
     * E24.1 — render auto-placed street lamps. Each lamp lives at its
     * own `aboveLayer`, so we apply the matching parallax factor
     * per-lamp (mirrors the per-car loop). Post + bulb are canvas
     * primitives — no sprite asset. Bulb glows yellow at night
     * (`nightStrength`); at noon it reads as dark grey.
     */
    private drawStreetLamps(
        ctx: CanvasRenderingContext2D,
        lamps: readonly import('../decor/streetLamps').StreetLamp[],
        nightStrength: number,
        worldScale: number,
        canvasW: number,
        canvasH: number,
        carPivotX: number,
        carPivotY: number,
    ): void {
        const CAMERA_HEIGHT_LAMPS = 20;
        const MAX_FACTOR_LAMPS = 10;
        for (const lamp of lamps) {
            const distance = CAMERA_HEIGHT_LAMPS - lamp.layer;
            const minDistance = CAMERA_HEIGHT_LAMPS / MAX_FACTOR_LAMPS;
            const f = distance < minDistance ? MAX_FACTOR_LAMPS : CAMERA_HEIGHT_LAMPS / distance;
            const k = worldScale * f;
            ctx.save();
            ctx.setTransform(
                k, 0, 0, k,
                Math.floor(canvasW / 2 - carPivotX * k),
                Math.floor(canvasH / 2 - carPivotY * k),
            );
            // Post: thin dark rectangle from lamp.y to lamp.y - bulbHeight.
            ctx.fillStyle = 'rgb(35, 35, 40)';
            ctx.fillRect(lamp.x - 1, lamp.y - lamp.bulbHeight, 2, lamp.bulbHeight);
            // Cap arm reaching out over the road (small horizontal stub).
            const armSign = lamp.y > 0 ? -1 : 1; // points toward road centre
            ctx.fillRect(lamp.x, lamp.y - lamp.bulbHeight, armSign * 6, 1.5);
            // Bulb: blends from dark grey (day) → warm yellow (night).
            const dayR = 90, dayG = 90, dayB = 95;
            const nightR = 255, nightG = 220, nightB = 150;
            const t = Math.max(0, Math.min(1, nightStrength));
            const r = dayR + (nightR - dayR) * t;
            const g = dayG + (nightG - dayG) * t;
            const b = dayB + (nightB - dayB) * t;
            ctx.fillStyle = `rgb(${r | 0}, ${g | 0}, ${b | 0})`;
            ctx.beginPath();
            ctx.arc(lamp.x + armSign * 6, lamp.y - lamp.bulbHeight, 2.6, 0, Math.PI * 2);
            ctx.fill();
            if (t > 0.1) {
                // Soft additive bulb glow — small radius, doesn't try to
                // be the real light spill (that's the PointLightGL bake).
                ctx.save();
                ctx.globalCompositeOperation = 'lighter';
                ctx.globalAlpha = 0.55 * t;
                const grad = ctx.createRadialGradient(
                    lamp.x + armSign * 6, lamp.y - lamp.bulbHeight, 0,
                    lamp.x + armSign * 6, lamp.y - lamp.bulbHeight, 14,
                );
                grad.addColorStop(0, `rgb(${nightR}, ${nightG}, ${nightB})`);
                grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
                ctx.fillStyle = grad;
                ctx.fillRect(lamp.x + armSign * 6 - 16, lamp.y - lamp.bulbHeight - 16, 32, 32);
                ctx.restore();
            }
            ctx.restore();
        }
    }

    /**
     * E24.2 — daytime sun shadows for lamps. Lamps are tall and thin,
     * so the shadow is essentially a sheared line from the post foot
     * to the projected bulb. Drawn in the SAME flat camera transform
     * the decoration shadows use (ctx is already pre-translated by
     * `floor(camera.position)` at call time); the lamp's own
     * parallax-per-layer scaling is dropped here so the shadow lands
     * on the ground cleanly. Faded out as `nightStrength` rises so we
     * don't double up with the night halo.
     */
    private drawStreetLampShadows(
        ctx: CanvasRenderingContext2D,
        lamps: readonly import('../decor/streetLamps').StreetLamp[],
        light: { angle: number; elevation: number },
        nightStrength: number,
    ): void {
        const dayFactor = Math.max(0, 1 - nightStrength);
        if (dayFactor < 0.05) return;
        const lightAngle = light.angle * Math.PI / 180;
        const lightElevation = Math.max(0.1, Math.min(1, light.elevation));
        const sx = Math.sin(lightAngle) / lightElevation;
        const sy = -Math.cos(lightAngle) / lightElevation;
        ctx.save();
        ctx.globalCompositeOperation = 'multiply';
        ctx.globalAlpha = 0.35 * dayFactor;
        ctx.lineCap = 'round';
        for (const lamp of lamps) {
            const armSign = lamp.y > 0 ? -1 : 1;
            const baseX = lamp.x;
            const baseY = lamp.y;
            // Bulb world position relative to lamp foot: armSign*6 along x,
            // -bulbHeight along y (lamp top). Add z-shear by light dir.
            const bulbZ = lamp.bulbHeight + lamp.layer * HEIGHT_PER_LAYER;
            const shadowX = baseX + armSign * 6 + sx * bulbZ;
            const shadowY = baseY - lamp.bulbHeight + sy * bulbZ;
            ctx.strokeStyle = 'rgb(20, 20, 20)';
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.moveTo(baseX, baseY);
            ctx.lineTo(shadowX, shadowY);
            ctx.stroke();
        }
        ctx.restore();
    }

    /**
     * E25.3 — render lamps for ONE specific layer, called inside
     * compositeTrack's per-layer loop where ctx already carries the
     * layer's parallax transform. The next layer's road surface will
     * paint AFTER this, so a lamp on layer L is naturally occluded by
     * any layer > L crossing over it. Drops the per-lamp transform
     * dance that drawStreetLamps did when called once at the end of
     * the frame.
     */
    private drawStreetLampsAtLayer(
        ctx: CanvasRenderingContext2D,
        lamps: readonly import('../decor/streetLamps').StreetLamp[],
        layer: number,
        nightStrength: number,
    ): void {
        const dayR = 90, dayG = 90, dayB = 95;
        const nightR = 255, nightG = 220, nightB = 150;
        const t = Math.max(0, Math.min(1, nightStrength));
        const r = (dayR + (nightR - dayR) * t) | 0;
        const g = (dayG + (nightG - dayG) * t) | 0;
        const b = (dayB + (nightB - dayB) * t) | 0;
        const bulbFill = `rgb(${r}, ${g}, ${b})`;
        // E27 — clearly recognisable streetlight at game scale. The
        // visual post height is decoupled from lamp.bulbHeight (which
        // is used by the LIGHTING physics — keeping it small keeps
        // shadows soft). Post 5w x 60h, arm 25 long, bulb r=12,
        // glow out to 60u.
        const VIS_POST_H = 60;
        const VIS_POST_W = 5;
        const VIS_ARM_LEN = 25;
        const VIS_ARM_W = 5;
        const VIS_BULB_R = 12;
        const VIS_GLOW_R = 60;
        for (const lamp of lamps) {
            if (lamp.layer !== layer) continue;
            // Post: thin dark rectangle from lamp.y upward.
            ctx.fillStyle = 'rgb(35, 35, 40)';
            ctx.fillRect(lamp.x - VIS_POST_W / 2, lamp.y - VIS_POST_H, VIS_POST_W, VIS_POST_H);
            // Arm reaching toward road centre.
            const armSign = lamp.y > 0 ? -1 : 1;
            ctx.fillRect(lamp.x, lamp.y - VIS_POST_H, armSign * VIS_ARM_LEN, VIS_ARM_W);
            // Bulb.
            const bulbCx = lamp.x + armSign * VIS_ARM_LEN;
            const bulbCy = lamp.y - VIS_POST_H;
            ctx.fillStyle = bulbFill;
            ctx.beginPath();
            ctx.arc(bulbCx, bulbCy, VIS_BULB_R, 0, Math.PI * 2);
            ctx.fill();
            // Dark bulb housing edge for definition.
            ctx.strokeStyle = 'rgb(20, 20, 25)';
            ctx.lineWidth = 2;
            ctx.stroke();
            if (t > 0.1) {
                ctx.save();
                ctx.globalCompositeOperation = 'lighter';
                ctx.globalAlpha = 0.6 * t;
                const grad = ctx.createRadialGradient(
                    bulbCx, bulbCy, 0,
                    bulbCx, bulbCy, VIS_GLOW_R,
                );
                grad.addColorStop(0, `rgb(${nightR}, ${nightG}, ${nightB})`);
                grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
                ctx.fillStyle = grad;
                const gs = VIS_GLOW_R + 4;
                ctx.fillRect(bulbCx - gs, bulbCy - gs, gs * 2, gs * 2);
                ctx.restore();
            }
        }
    }

    /**
     * E25.3 — daytime sun shadows for lamps on ONE specific layer.
     * Same shear math as drawStreetLampShadows but called per-layer so
     * the shadow lands on the correct receiver surface.
     */
    private drawStreetLampShadowsAtLayer(
        ctx: CanvasRenderingContext2D,
        lamps: readonly import('../decor/streetLamps').StreetLamp[],
        layer: number,
        light: { angle: number; elevation: number },
        nightStrength: number,
    ): void {
        const dayFactor = Math.max(0, 1 - nightStrength);
        if (dayFactor < 0.05) return;
        const lightAngle = light.angle * Math.PI / 180;
        const lightElevation = Math.max(0.1, Math.min(1, light.elevation));
        const sx = Math.sin(lightAngle) / lightElevation;
        const sy = -Math.cos(lightAngle) / lightElevation;
        ctx.save();
        ctx.globalCompositeOperation = 'multiply';
        ctx.globalAlpha = 0.35 * dayFactor;
        ctx.lineCap = 'round';
        ctx.strokeStyle = 'rgb(20, 20, 20)';
        ctx.lineWidth = 2;
        for (const lamp of lamps) {
            if (lamp.layer !== layer) continue;
            const armSign = lamp.y > 0 ? -1 : 1;
            const baseX = lamp.x;
            const baseY = lamp.y;
            const bulbZ = lamp.bulbHeight + lamp.layer * HEIGHT_PER_LAYER;
            const shadowX = baseX + armSign * 6 + sx * bulbZ;
            const shadowY = baseY - lamp.bulbHeight + sy * bulbZ;
            ctx.beginPath();
            ctx.moveTo(baseX, baseY);
            ctx.lineTo(shadowX, shadowY);
            ctx.stroke();
        }
        ctx.restore();
    }

    /**
     * E25.4 — runtime composite: copy the static lit canvas to a
     * scratch canvas, then per-frame cut car-shadow holes via
     * destination-out for each lamp on this receiver layer that
     * actually covers the car. The static bake stays clean for the
     * next frame.
     *
     * Falls back to returning the lit canvas unchanged when the car
     * isn't on this layer or no lamps are in shadow range.
     */
    private applyCarShadowToLitCanvas(
        lit: HTMLCanvasElement,
        receiverLayer: number,
        localPlayer: Player | undefined,
        streetLamps: readonly import('../decor/streetLamps').StreetLamp[] | undefined,
        track: Track,
    ): HTMLCanvasElement {
        if (!localPlayer || !streetLamps || streetLamps.length === 0) return lit;
        const car = localPlayer.car;
        const carLayer = car.layer ?? 0;
        if (carLayer !== receiverLayer) return lit;
        // Collect nearby lamps that ILLUMINATE this receiver.
        // E26: lamp.layer = roadLayer + 1 (lamps sit one layer above
        // the road they border), so a lamp lights this receiver iff
        // lamp.layer > receiverLayer.
        // P092 — extend the cull by the car's bounding-radius
        // (corner-to-center) so we keep drawing the shadow until the
        // entire body has exited the lit disc. Without this, the near
        // side of the car is still inside the halo when the center
        // crosses the radius and the shadow visibly vanishes mid-pool.
        const dims = car.carType?.dimensions;
        const carBoundingRadius = dims
            ? Math.hypot(dims.width, dims.length) * 0.5
            : 20;
        // Each in-range lamp gets a per-lamp `weight` ≈ that lamp's
        // contribution at the car's position, using the same
        // (1 - r²)² falloff the GL bake uses (`PointLightGL.LAMP_FRAG_SRC`).
        // Shadow alpha = weight / Σweights — so a lamp whose halo
        // barely reaches the car only contributes a faint shadow,
        // and the alpha goes smoothly to 0 as the car leaves the
        // halo. Fixes both the in-overlap "wrong-side full shadow"
        // and the "pop when leaving radius" artifacts (P098).
        const inRange: { lamp: typeof streetLamps[number]; weight: number }[] = [];
        let totalWeight = 0;
        for (const lamp of streetLamps) {
            if (lamp.layer <= receiverLayer) continue;
            const dx = lamp.x - car.position.x;
            const dy = lamp.y - car.position.y;
            const distSq = dx * dx + dy * dy;
            const cutoff = lamp.radius + carBoundingRadius;
            if (distSq > cutoff * cutoff) continue;
            // r ∈ [0, 1+]; clamp at 1 since fall is 0 past the radius.
            const r = Math.min(1, Math.sqrt(distSq) / lamp.radius);
            const fall = (1 - r * r);
            const weight = fall * fall;
            inRange.push({ lamp, weight });
            totalWeight += weight;
        }
        if (inRange.length === 0 || totalWeight <= 0) return lit;

        if (!this.lampShadowScratch) {
            this.lampShadowScratch = document.createElement('canvas');
        }
        const scratch = this.lampShadowScratch;
        if (scratch.width !== lit.width) scratch.width = lit.width;
        if (scratch.height !== lit.height) scratch.height = lit.height;
        const sctx = scratch.getContext('2d');
        if (!sctx) return lit;
        sctx.clearRect(0, 0, scratch.width, scratch.height);
        sctx.drawImage(lit, 0, 0);

        const corners = car.getCorners();
        const wr = track.getLightingWorldRect() ?? { x: 0, y: 0, w: track.mapSize.width, h: track.mapSize.height };
        const sx = scratch.width / wr.w;
        const sy = scratch.height / wr.h;
        const ox = wr.x;
        const oy = wr.y;
        // Car silhouette height above the receiver. Small but non-zero
        // so the projected shadow extends past the car footprint.
        const carZ = receiverLayer * HEIGHT_PER_LAYER + 8;
        const recvZ = receiverLayer * HEIGHT_PER_LAYER;

        sctx.save();
        sctx.globalCompositeOperation = 'destination-out';
        sctx.fillStyle = 'rgb(0,0,0)';
        for (const { lamp, weight } of inRange) {
            // P098 — proportional shadow strength. A lamp that's
            // barely reaching the car contributes a faint shadow;
            // a dominant lamp gets near-full opacity. Goes smoothly
            // to 0 at the lamp's radius edge (fall=0 there) so no
            // pop on exit.
            sctx.globalAlpha = weight / totalWeight;
            const lampZ = lamp.layer * HEIGHT_PER_LAYER + lamp.bulbHeight;
            // Project the four car corners. Skip if degenerate (lamp
            // at the same Z as the car silhouette would divide by 0).
            if (lampZ <= carZ) continue;
            const p0 = projectShadowVertex({ x: lamp.x, y: lamp.y, z: lampZ }, { x: corners[0].x, y: corners[0].y, z: carZ }, recvZ);
            const p1 = projectShadowVertex({ x: lamp.x, y: lamp.y, z: lampZ }, { x: corners[1].x, y: corners[1].y, z: carZ }, recvZ);
            const p2 = projectShadowVertex({ x: lamp.x, y: lamp.y, z: lampZ }, { x: corners[3].x, y: corners[3].y, z: carZ }, recvZ);
            const p3 = projectShadowVertex({ x: lamp.x, y: lamp.y, z: lampZ }, { x: corners[2].x, y: corners[2].y, z: carZ }, recvZ);
            // E27.2 — instead of drawing the projected polygon alone
            // (which leaves a gap between the car body and the
            // far-end shadow), draw the convex hull of (car corners
            // ∪ projected corners). The hull is a single connected
            // polygon covering from the car silhouette out to the
            // far edge — the shadow stays attached.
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
            const hull = convexHull(pts);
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

    private drawRampSurfaces(
        ctx: CanvasRenderingContext2D,
        receiverLayer: number,
        factorForLayer: (L: number) => number,
        worldScale: number,
        canvasCenterX: number,
        canvasCenterY: number,
        pivotX: number,
        pivotY: number,
        layerAlpha: number,
        layerTransitions: LayerTransitionController,
        streetLamps?: readonly import('../decor/streetLamps').StreetLamp[],
        nightStrength: number = 0,
        track?: Track,
    ): void {
        const transitions = layerTransitions.getTransitions();
        if (transitions.length === 0) return;

        let touchedAny = false;
        const worldToScreen = (wx: number, wy: number, k: number): [number, number] => [
            canvasCenterX + (wx - pivotX) * k,
            canvasCenterY + (wy - pivotY) * k,
        ];

        // E22.3 — perspective-correct trail pass. Lazily build the WebGL
        // helper sized to the current canvas; resize() is a no-op when
        // the size is already correct. Touched flag means: a ramp at
        // this receiverLayer actually had trail content to sample.
        const canvasW = this.canvasSizeRef.width;
        const canvasH = this.canvasSizeRef.height;
        if (!this.rampTrailGL) {
            this.rampTrailGL = new RampTrailGL({ width: canvasW, height: canvasH });
        } else {
            this.rampTrailGL.resize(canvasW, canvasH);
        }
        const gl = this.rampTrailGL;
        const glEnabled = gl.isEnabled();
        let glTouched = false;
        // P084 — second GL instance for the per-ramp lit-canvas warp.
        // Same RampTrailGL class, separate output canvas so trails can
        // be blitted with default compositing and lit pixels with
        // 'lighter' (additive).
        if (!this.rampLightGL) {
            this.rampLightGL = new RampTrailGL({ width: canvasW, height: canvasH });
        } else {
            this.rampLightGL.resize(canvasW, canvasH);
        }
        const litGL = this.rampLightGL;
        const dbgDisableRampWarpLight = typeof window !== 'undefined'
            && (window as unknown as { __SWAYTRACE_DISABLE_RAMP_WARP_LIGHT__?: boolean })
                .__SWAYTRACE_DISABLE_RAMP_WARP_LIGHT__ === true;
        const litGLEnabled = litGL.isEnabled() && nightStrength > 0.02 && !!track && !dbgDisableRampWarpLight;
        let litGLTouched = false;
        const litWR = litGLEnabled ? track!.getLightingWorldRect() : null;
        if (litGLEnabled && litWR) {
            litGL.beginFrame();
        }
        // E22.4 — per-frame cap. Above N=4 visible ramps, skip the rest
        // (rare; the typical screen has 0–2 ramps in view). Perf counters
        // accumulate into frameCompStats so the live-debug log can verify
        // the ≤1ms budget.
        const MAX_GL_RAMPS_PER_FRAME = 4;
        const debugOnGL = liveDebug.enabled();
        let glDrawn = 0;
        let glCulled = 0;
        const glT0 = debugOnGL ? performance.now() : 0;

        for (const t of transitions) {
            // Paint each ramp exactly once — during its HIGH layer's pass —
            // so the seam visually meets the high layer's road. Skip
            // degenerate same-layer entries (chunker shouldn't emit those
            // but guard anyway).
            if (t.fromLayer === t.toLayer) continue;
            const lo = Math.min(t.fromLayer, t.toLayer);
            const hi = Math.max(t.fromLayer, t.toLayer);
            if (hi !== receiverLayer) continue;
            // E18.4 — visible warp uses the gameplay polygon so the
            // tilted ramp stays inside the seam zone. Track carves
            // each per-layer canvas asymmetrically with renderExtension
            // so the chunker's ribbon overlap stays hidden behind it.
            const poly = t.polygon;
            if (poly.length < 4) continue;

            const kLo = worldScale * factorForLayer(lo);
            const kHi = worldScale * factorForLayer(hi);

            // Polygon vertex order from buildSeamPolygon (LayerChunker):
            //   v0 = prev + n   (fromLayer-side, +normal)
            //   v1 = next + n   (toLayer-side,   +normal)
            //   v2 = next - n   (toLayer-side,   -normal)
            //   v3 = prev - n   (fromLayer-side, -normal)
            // "fromLayer-side" maps to `lo` when fromLayer < toLayer, else
            // to `hi`. We always want the low-factor corners on the side
            // that touches the low layer's road and the high-factor corners
            // on the side touching the high layer's road.
            const fromIsLo = t.fromLayer === lo;
            const kFor = (vIdx: number): number => {
                // v0, v3 are on the fromLayer side; v1, v2 on the toLayer side.
                const isFromSide = vIdx === 0 || vIdx === 3;
                const onLowSide = isFromSide ? fromIsLo : !fromIsLo;
                return onLowSide ? kLo : kHi;
            };

            const s0 = worldToScreen(poly[0][0], poly[0][1], kFor(0));
            const s1 = worldToScreen(poly[1][0], poly[1][1], kFor(1));
            const s2 = worldToScreen(poly[2][0], poly[2][1], kFor(2));
            const s3 = worldToScreen(poly[3][0], poly[3][1], kFor(3));

            if (!touchedAny) {
                touchedAny = true;
                ctx.save();
                ctx.setTransform(1, 0, 0, 1, 0, 0);
                ctx.globalAlpha = layerAlpha;
                // Debug-toggle: window.__SWAYTRACE_RAMP_DEBUG__ === true
                // makes the warp magenta so the harness can see exactly
                // which pixels the warp covers vs. anything else painting
                // in the seam area.
                const debugColor = (typeof window !== 'undefined' && (window as any).__SWAYTRACE_RAMP_DEBUG__);
                ctx.fillStyle = debugColor ? 'rgb(255,0,255)' : 'rgb(60,60,60)';
                ctx.strokeStyle = debugColor ? 'rgb(0,255,255)' : 'rgb(0,0,0)';
                ctx.lineJoin = 'round';
                ctx.lineCap = 'round';
            }
            // Match the screen-space thickness of the adjacent road walls
            // (drawLayer uses lineWidth=20 in world units, so the LOW road's
            // wall reads as ~20·kLo screen pixels and the HIGH road's as
            // ~20·kHi). Without this the warp wall is a thin 4-pixel line
            // and the road walls meet it at a fat ~14-pixel terminus, which
            // visually reads as dark "blobs" sticking off the warp corners.
            // Average of the two factors → close enough match at both ends.
            ctx.lineWidth = 20 * (kLo + kHi) * 0.5;

            // Trapezoid as two triangles.
            ctx.beginPath();
            ctx.moveTo(s0[0], s0[1]);
            ctx.lineTo(s1[0], s1[1]);
            ctx.lineTo(s2[0], s2[1]);
            ctx.closePath();
            ctx.fill();
            ctx.beginPath();
            ctx.moveTo(s0[0], s0[1]);
            ctx.lineTo(s2[0], s2[1]);
            ctx.lineTo(s3[0], s3[1]);
            ctx.closePath();
            ctx.fill();

            // Walls = the two long edges along the road tangent: v0→v1 (+n
            // side) and v3→v2 (−n side). Drawn warped so they follow the
            // tilt rather than snapping to one layer's factor.
            ctx.beginPath();
            ctx.moveTo(s0[0], s0[1]);
            ctx.lineTo(s1[0], s1[1]);
            ctx.stroke();
            ctx.beginPath();
            ctx.moveTo(s3[0], s3[1]);
            ctx.lineTo(s2[0], s2[1]);
            ctx.stroke();

            // P087 — sample the SINGLE dedicated ramp lit canvas. Built
            // once at bake time from ALL lamps (no layer filter), masked
            // to the union of ramp polygons. One sample = one smooth
            // gradient, no double-counting that the previous dual-sample
            // had where chunks' per-layer canvases overlapped near the
            // seam (HI lamp baked into both lo + hi canvases → 2× light
            // in that strip → visible "3 disjoint light layers" on the
            // ramp surface). The unused litLo/litHi paths and the trail
            // canvas's hi-layer-filter still live in their original
            // places; this only changes the lit canvas the warp samples.
            if (litGLEnabled && litWR) {
                const uvsLit: [number, number][] = [
                    worldToUV(poly[0][0], poly[0][1], { x: litWR.x, y: litWR.y, w: litWR.w, h: litWR.h }),
                    worldToUV(poly[1][0], poly[1][1], { x: litWR.x, y: litWR.y, w: litWR.w, h: litWR.h }),
                    worldToUV(poly[2][0], poly[2][1], { x: litWR.x, y: litWR.y, w: litWR.w, h: litWR.h }),
                    worldToUV(poly[3][0], poly[3][1], { x: litWR.x, y: litWR.y, w: litWR.w, h: litWR.h }),
                ];
                const alphaIn = layerAlpha * nightStrength;
                const litRamp = track!.getRampLitCanvas();
                if (litRamp) {
                    litGL.setSourceFromCanvas(litRamp);
                    litGL.drawWarpQuad([s0, s1, s2, s3], uvsLit, alphaIn);
                    litGLTouched = true;
                }
            }

            // E22.3 — sample the LO layer's trail canvas through this
            // warp polygon and rasterise into the GL offscreen. Stamps
            // emitted while the car is inside the transition got rerouted
            // to `lo` by E22.1, so a single canvas-region sample covers
            // the whole ramp's trail.
            // E22.4 — screen-AABB cull + per-frame cap. Mirrors the
            // mountain-blob cull in compositeTrack (see line ~1755).
            if (glEnabled && glDrawn < MAX_GL_RAMPS_PER_FRAME) {
                const sMinX = Math.min(s0[0], s1[0], s2[0], s3[0]);
                const sMaxX = Math.max(s0[0], s1[0], s2[0], s3[0]);
                const sMinY = Math.min(s0[1], s1[1], s2[1], s3[1]);
                const sMaxY = Math.max(s0[1], s1[1], s2[1], s3[1]);
                const onScreen = sMaxX >= 0 && sMinX <= canvasW
                              && sMaxY >= 0 && sMinY <= canvasH;
                if (!onScreen) {
                    glCulled++;
                } else {
                    const trailsLo = this.trailsForLayerOrNull(lo);
                    if (trailsLo) {
                        let minX = poly[0][0], maxX = poly[0][0];
                        let minY = poly[0][1], maxY = poly[0][1];
                        for (let i = 1; i < poly.length; i++) {
                            const px = poly[i][0], py = poly[i][1];
                            if (px < minX) minX = px;
                            else if (px > maxX) maxX = px;
                            if (py < minY) minY = py;
                            else if (py > maxY) maxY = py;
                        }
                        const srcW = maxX - minX;
                        const srcH = maxY - minY;
                        if (srcW > 0 && srcH > 0) {
                            const region = trailsLo.extractRegionAsCanvas(minX, minY, srcW, srcH);
                            if (region) {
                                const srcRect = { x: minX, y: minY, w: srcW, h: srcH };
                                const uvs: [number, number][] = [
                                    worldToUV(poly[0][0], poly[0][1], srcRect),
                                    worldToUV(poly[1][0], poly[1][1], srcRect),
                                    worldToUV(poly[2][0], poly[2][1], srcRect),
                                    worldToUV(poly[3][0], poly[3][1], srcRect),
                                ];
                                if (!glTouched) {
                                    gl.beginFrame();
                                    glTouched = true;
                                }
                                gl.setSourceFromCanvas(region);
                                gl.drawWarpQuad([s0, s1, s2, s3], uvs, layerAlpha);
                                glDrawn++;
                            }
                        }
                    }
                }
            } else if (glEnabled) {
                // Past the per-frame cap — count as culled.
                glCulled++;
            }
        }

        if (touchedAny) {
            // Composite the GL-rendered warp trails on top of the solid
            // grey warp fill. Still in the identity transform that the
            // first-ramp branch set up, so a direct drawImage at (0, 0)
            // lands on screen pixels.
            if (glTouched) {
                const prevAlpha = ctx.globalAlpha;
                ctx.globalAlpha = 1;
                ctx.drawImage(gl.getOutputCanvas(), 0, 0);
                ctx.globalAlpha = prevAlpha;
            }
            // P084 — lit-canvas warp pixels blitted ADDITIVELY (lighter)
            // so the lamp halos brighten the ramp surface like 'screen'
            // blend does on flat road, instead of overwriting it as a
            // colored opaque patch.
            if (litGLTouched) {
                const prevAlpha = ctx.globalAlpha;
                const prevOp = ctx.globalCompositeOperation;
                ctx.globalAlpha = 1;
                ctx.globalCompositeOperation = 'lighter';
                ctx.drawImage(litGL.getOutputCanvas(), 0, 0);
                ctx.globalCompositeOperation = prevOp;
                ctx.globalAlpha = prevAlpha;
            }
            // Restore the L-specific transform compositeTrack established
            // before this call — subsequent ring/trail painting depends on
            // it.
            ctx.restore();
        }
        if (debugOnGL) {
            this.frameCompStats.rampTrailGLMs += performance.now() - glT0;
            this.frameCompStats.rampTrailDrawn += glDrawn;
            this.frameCompStats.rampTrailCulled += glCulled;
        }
    }

    /**
     * E18.5 — strip-based shadow pass for one ramp's tilted surface.
     *
     * The regular per-layer shadow pass (drawShadowsForReceiver) clips to
     * a single per-layer canvas and uses a single parallax factor. The
     * ramp's receiver layer + parallax factor BOTH lerp continuously
     * between the from-layer and the to-layer along the warp's tangent,
     * so we approximate by subdividing the warp into N strips along that
     * tangent and rendering one shadow pass per strip. Each strip uses
     * its midpoint receiver layer (which sets the cast-height offset for
     * every caster) and midpoint parallax factor (which projects every
     * silhouette to screen). N = max(1, |L_hi − L_lo|) so a 2-layer ramp
     * gets 2 strips, a 3-layer ramp gets 3, etc. — one strip per layer
     * boundary the ramp crosses.
     *
     * Called once per ramp during the HIGH-layer composite pass, after
     * drawRampSurfaces has painted the warp itself.
     */
    private drawShadowsForRamps(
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
        const screenW = this.canvasSizeRef.width;
        const screenH = this.canvasSizeRef.height;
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

    private drawShadowsForOneRamp(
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

        const CAR_HEIGHT = 1.5;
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
            ctxLocal: CanvasRenderingContext2D,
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

        ctx.beginPath();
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
            if (f.kind !== 'mountain') continue;
            const peakL = Math.max(f.baseLayer, f.peakLayer);
            const baseL = Math.min(f.baseLayer, f.peakLayer);
            if (peakL <= minRampL) continue;
            const featureSpan = peakL - baseL;
            if (featureSpan <= 0) continue;
            const worstHeight = (peakL - minRampL) * HEIGHT_PER_LAYER;
            const padX = f.baseRadius + Math.abs(lightDirX) * worstHeight;
            const padY = f.baseRadius + Math.abs(lightDirY) * worstHeight;
            if (f.x + padX < warpMinX || f.x - padX > warpMaxX) continue;
            if (f.y + padY < warpMinY || f.y - padY > warpMaxY) continue;
            const t_center = tFor(f.x, f.y);
            const L_recv_center = recvLayer(t_center);
            const tCut = Math.max(0, Math.min(1, (L_recv_center - baseL) / featureSpan));
            const cutRadius = f.baseRadius * (1 - 0.75 * tCut);
            if (cutRadius > 0) {
                if (tracePolygon(
                    ctx,
                    (i) => {
                        const theta = (i / ELLIPSE_SAMPLES) * Math.PI * 2;
                        return [f.x + cutRadius * Math.cos(theta), f.y + cutRadius * Math.sin(theta) * 0.7];
                    },
                    ELLIPSE_SAMPLES,
                    baseL,
                )) added = true;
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
                if (tracePolygon(
                    ctx,
                    (i) => [poly[i][0], poly[i][1]],
                    poly.length,
                    blobLayer,
                )) added = true;
                mRampN++; mRampV += poly.length;
            }
        }
        if (mRampDbg) {
            this.frameMtnStats.shadowMs += performance.now() - mRampT0;
            this.frameMtnStats.shadowCount += mRampN;
            this.frameMtnStats.shadowVerts += mRampV;
            this.frameMtnStats.shadowCulled += mRampC;
        }

        // ── 2. Bridge / road chunks at integer layer > the lowest end
        // of the ramp. Per-vertex projection sheers the silhouette to
        // match the warp's tilt without strip seams.
        const extras = track.getExtraBoundariesForRender();
        const extraLayers = (track as unknown as { extraLayerForRender: number[] }).extraLayerForRender;
        const minRampLayer = Math.min(fromLayer, toLayer);
        const maxRampLayer = Math.max(fromLayer, toLayer);
        for (let ci = 0; ci < extras.length; ci++) {
            const cLayer = extraLayers?.[ci] ?? 0;
            // Skip any chunk at or below the ramp's HIGH end. The ramp's
            // own from/to chunks visually sit ON the warp's surface and
            // would otherwise project back onto themselves, making the
            // ramp look perpetually shadowed. Only chunks STRICTLY above
            // the ramp top (a real overpass) cast onto the warp.
            if (cLayer <= maxRampLayer) continue;
            const chunkHeight = (cLayer - minRampLayer) * HEIGHT_PER_LAYER;
            const padCx = Math.abs(lightDirX) * chunkHeight;
            const padCy = Math.abs(lightDirY) * chunkHeight;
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
                if (tracePolygon(ctx, (i) => [ring[i][0], ring[i][1]], ring.length, cLayer)) added = true;
            }
        }

        // ── 3. Cars ──
        if (players) {
            for (const id in players) {
                const car = players[id]?.car;
                if (!car) continue;
                const carLayer = car.layer ?? 0;
                const carZ = Math.max(0, car.z ?? 0);
                // Use the receiver at the car's position to size the
                // stamp sweep length (per-vertex h still varies along
                // the sweep through tracePolygon).
                const t_car = tFor(car.position.x, car.position.y);
                const L_recv_car = recvLayer(t_car);
                const headHeight = (carLayer - L_recv_car) * HEIGHT_PER_LAYER + CAR_HEIGHT + carZ;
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
                for (let s = 0; s <= CAR_STAMP_STEPS; s++) {
                    const tau = s / CAR_STAMP_STEPS;
                    const cx = car.position.x + maxOffX * tau;
                    const cy = car.position.y + maxOffY * tau;
                    // The stamp is already at its projected world
                    // position (we apply the light offset HERE rather
                    // than letting tracePolygon do it), so cast at the
                    // ramp's surface layer (height 0 ⇒ no extra shift).
                    if (tracePolygon(
                        ctx,
                        (i) => [
                            cx + corners[i][0] * cosA - corners[i][1] * sinA,
                            cy + corners[i][0] * sinA + corners[i][1] * cosA,
                        ],
                        4,
                        recvLayer(tFor(cx, cy)),
                    )) added = true;
                }
            }
        }

        if (added) {
            ctx.globalCompositeOperation = 'multiply';
            // Same shadow strength as drawShadowsForReceiver (0.45)
            // scaled by the current layer alpha (carries any bridge
            // fade applied to the HIGH chunk's pass) and the day-cycle
            // shadow-strength modifier (E21 — softer night shadows).
            ctx.globalAlpha = 0.45 * layerAlpha * this.frameShadowStrength;
            ctx.fillStyle = 'rgba(0, 0, 0, 1)';
            ctx.fill();
        }
        ctx.restore();
    }

    private ensureBgSpriteLoaded(src: string): HTMLImageElement | undefined {
        const existing = this.bgLayerSprites.get(src);
        if (existing) return existing;
        const img = new Image();
        // E20 follow-up — warn once per failed sprite. Lazy-loading hides
        // CDN / asset-rename problems behind a silent blank layer; a
        // console.warn lets the author notice from DevTools without
        // adding a UI toast that would pop up on every page.
        img.onerror = () => {
            // eslint-disable-next-line no-console
            console.warn(`[bg-sprite] failed to load: ${src}`);
        };
        img.src = src;
        this.bgLayerSprites.set(src, img);
        return img;
    }

    /**
     * E21.2 — draw a single collectible orb at world (x,y) in the
     * current ctx transform. Bright warm core + soft halo, gentle
     * ~1Hz pulse on the core's radius and alpha. tNowMs drives the
     * pulse so the orb breathes at a constant rate regardless of fps.
     */
    private drawCollectibleOrb(ctx: CanvasRenderingContext2D, x: number, y: number, tNowMs: number): void {
        // P068 — 5× diameter so the orb is easy to spot and easy to pick
        // up at race speed. Core base 50 (was 10) pulsing to ~65; halo
        // 150 (was 30).
        const phase = (tNowMs / 600) % (Math.PI * 2);
        const pulse = 0.5 + 0.5 * Math.sin(phase); // 0..1
        const coreR = 50 + pulse * 15;
        const haloR = 150;
        const coreAlpha = 0.85 + pulse * 0.15; // 0.85..1.0
        // Halo gradient (large soft falloff).
        const haloGrad = ctx.createRadialGradient(x, y, 0, x, y, haloR);
        haloGrad.addColorStop(0, `rgba(255, 220, 130, ${0.45 * (0.7 + pulse * 0.3)})`);
        haloGrad.addColorStop(0.4, `rgba(255, 200, 80, ${0.18 * (0.7 + pulse * 0.3)})`);
        haloGrad.addColorStop(1, 'rgba(255, 200, 80, 0)');
        ctx.fillStyle = haloGrad;
        ctx.beginPath();
        ctx.arc(x, y, haloR, 0, Math.PI * 2);
        ctx.fill();
        // Core (small bright disk on top of the halo).
        const coreGrad = ctx.createRadialGradient(x, y, 0, x, y, coreR);
        coreGrad.addColorStop(0, `rgba(255, 252, 220, ${coreAlpha})`);
        coreGrad.addColorStop(0.6, `rgba(255, 220, 120, ${coreAlpha * 0.85})`);
        coreGrad.addColorStop(1, 'rgba(255, 180, 60, 0)');
        ctx.fillStyle = coreGrad;
        ctx.beginPath();
        ctx.arc(x, y, coreR, 0, Math.PI * 2);
        ctx.fill();
    }

    /** P024 — debug HUD reads the prior frame's per-layer shadow state here. */
    public getLastShadowStats(): readonly ShadowStat[] {
        return this.lastShadowStats;
    }

    private compositeTrack(ctx: CanvasRenderingContext2D, track: Track, localPlayer: Player | undefined, localPlayerLayer: number, frameStepMs: number, worldScale: number = 1, layerTransitions?: LayerTransitionController, light?: { angle: number; elevation: number }, players?: { [key: string]: Player }, collectibles?: readonly import('../collectibles/spawn').Collectible[], nightStrength: number = 0, streetLamps?: readonly import('../decor/streetLamps').StreetLamp[]): void {
        // P024 — reset diagnostics; drawShadowsForReceiver appends per call.
        this.lastShadowStats = [];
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

        if (!this.layerCanvases || this.layerCanvases.size === 0) {
            ctx.drawImage(this.trackCtx.canvas, 0, 0);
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
        const canvasCenterX = this.canvasSizeRef.width / 2;
        const canvasCenterY = this.canvasSizeRef.height / 2;
        const pivotX = canvasCenterX / worldScale - this.camera.position.x;
        const pivotY = canvasCenterY / worldScale - this.camera.position.y;
        this.lastParallaxFactor.clear();

        const debugOn = liveDebug.enabled();
        // P056 — always read performance.now() so the jitter ring (which
        // runs regardless of debug=1) has real timestamps. Cheap on
        // modern engines (~50ns); we already pay for it on most frames
        // anyway.
        const tNow = performance.now();
        const wantSnapshot = debugOn && (tNow - this.debugLastSnapshotMs) >= 250;
        // P056 — register the J hotkey on the first frame and ALWAYS
        // populate the ring buffer (regardless of debug=1) so a press
        // works even if the user accidentally dropped the URL param.
        // Cost is a few arithmetic ops + an object literal per frame.
        if (!this.jitterHotkeyRegistered) this.setupJitterHotkey();
        // P056 — jitter ring entry. factorForLayer is in scope as the
        // top-of-method closure; use the player's layer factor since
        // that's the transform the car sits in. subX/subY (fractional
        // remainder of the raw transform origin) is the most direct
        // wobble signal — when these jump non-monotonically frame-to-
        // frame, the world translation steps in integer pixels while
        // the camera moves smoothly → visible snap.
        {
            const dtRender = this.jitterLastRenderT > 0 ? tNow - this.jitterLastRenderT : 0;
            this.jitterLastRenderT = tNow;
            const playerFactor = factorForLayer(localPlayerLayer);
            const kPlayer = worldScale * playerFactor;
            const rawTx = canvasCenterX - pivotX * kPlayer;
            const rawTy = canvasCenterY - pivotY * kPlayer;
            const txFloor = Math.floor(rawTx);
            const tyFloor = Math.floor(rawTy);
            const entry = {
                t: +tNow.toFixed(2),
                dtRender: +dtRender.toFixed(2),
                dtStep: frameStepMs,
                carX: px, carY: py,
                carA: localPlayer?.car?.angle ?? null,
                camX: this.camera.position.x,
                camY: this.camera.position.y,
                playerLayer: localPlayerLayer,
                rawTx: +rawTx.toFixed(3),
                rawTy: +rawTy.toFixed(3),
                txFloor, tyFloor,
                subX: +(rawTx - txFloor).toFixed(3),
                subY: +(rawTy - tyFloor).toFixed(3),
                worldScale,
                layerFactor: playerFactor,
            };
            this.jitterRing.push(entry);
            if (this.jitterRing.length > this.jitterRingMax) {
                this.jitterRing.shift();
            }
            // P059 — also append to the continuous stream buffer (debug=1
            // only, since this writes ~10KB/s to the live-debug log).
            // Buffer caps at JITTER_STREAM_FRAMES; oldest drops if a flush
            // is overdue (window throttled).
            if (debugOn) {
                this.jitterStreamBuf.push(entry);
                if (this.jitterStreamBuf.length > this.JITTER_STREAM_FRAMES) {
                    this.jitterStreamBuf.shift();
                }
                if (tNow - this.jitterStreamLastFlushT >= this.JITTER_STREAM_MS) {
                    this.jitterStreamCounter++;
                    liveDebug.emit({
                        t: tNow,
                        kind: 'jitterStream',
                        streamId: this.jitterStreamCounter,
                        frames: this.jitterStreamBuf.slice(),
                    });
                    this.jitterStreamBuf.length = 0;
                    this.jitterStreamLastFlushT = tNow;
                }
            }
        }
        // P052 — reset mountain perf accumulator at the top of the frame.
        if (debugOn) {
            this.frameMtnStats.fillMs = 0;
            this.frameMtnStats.fillCount = 0;
            this.frameMtnStats.fillVerts = 0;
            this.frameMtnStats.fillCullable = 0;
            this.frameMtnStats.shadowMs = 0;
            this.frameMtnStats.shadowCount = 0;
            this.frameMtnStats.shadowVerts = 0;
            this.frameMtnStats.shadowCulled = 0;
            this.lastFrameMtnPerLayer.length = 0;
            // P053 — composite phase accumulator.
            this.frameCompStats.surfaceMs = 0;
            this.frameCompStats.rampSurfaceMs = 0;
            this.frameCompStats.rampShadowMs = 0;
            this.frameCompStats.recvShadowMs = 0;
            this.frameCompStats.trailMs = 0;
            this.frameCompStats.layerIters = 0;
            this.frameCompStats.recvLayers = 0;
            this.frameCompStats.rampTrailGLMs = 0;
            this.frameCompStats.rampTrailDrawn = 0;
            this.frameCompStats.rampTrailCulled = 0;
            this.lastFrameCompPerLayer.length = 0;
        }
        const snapshotLayers: Array<{ L: number; alpha: number; target: number; d: number; bridgeOver: boolean }> = [];
        // P033 — EMA blend factor: k = 1 - exp(-dt / τ). Same per frame
        // for every layer; hoist outside the loop.
        const emaK = 1 - Math.exp(-frameStepMs / SMOOTH_TAU_MS);

        for (const L of layers) {
            const surface = this.layerCanvases.get(L);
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
            // P034 — glow falloff target alpha. Active when the layer is
            // ABOVE the player AND the player is on their own layer AND
            // a bridge-flagged chunk exists within glow range. No more
            // hard inside-polygon gate; the fade kicks in as the car
            // approaches the polygon.
            let target = 1.0;
            if (
                L > localPlayerLayer
                && playerInOwnLayer
                && dBridge < GLOW_APPROACH_RADIUS
            ) {
                // Map dBridge ∈ [-GLOW_FULL_FADE_DEPTH, +GLOW_APPROACH_RADIUS]
                // → tRaw ∈ [1, 0]. Clamp at the ends.
                const denom = GLOW_APPROACH_RADIUS + GLOW_FULL_FADE_DEPTH;
                const tRaw = Math.max(0, Math.min(1, (GLOW_APPROACH_RADIUS - dBridge) / denom));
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
            const prevAlpha = this.smoothedBridgeAlpha.get(L) ?? 1.0;
            const alpha = prevAlpha + (target - prevAlpha) * emaK;
            this.smoothedBridgeAlpha.set(L, alpha);
            this.lastFrameAlpha.set(L, alpha);

            if (debugOn) {
                const prev = this.debugPrevAlpha.get(L);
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
                    this.debugPrevAlpha.set(L, alpha);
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
            this.lastParallaxFactor.set(L, factor);
            const k = worldScale * factor;
            ctx.save();
            ctx.setTransform(
                k, 0, 0, k,
                canvasCenterX - pivotX * k,
                canvasCenterY - pivotY * k,
            );
            ctx.globalAlpha = alpha;
            // P053 — phase timers. Each `if (debugOn) tX = performance.now()`
            // pattern only fires under debug=1; production keeps a single
            // boolean check per phase.
            let sfcMs = 0, rmpMs = 0, rmpShMs = 0, shMs = 0, trlMs = 0;
            let tSurface = 0;
            if (debugOn) tSurface = performance.now();
            if (surface) ctx.drawImage(surface, 0, 0);
            if (debugOn) {
                sfcMs = performance.now() - tSurface;
                this.frameCompStats.surfaceMs += sfcMs;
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
            if (layerTransitions) {
                let tRmp = 0;
                if (debugOn) tRmp = performance.now();
                this.drawRampSurfaces(
                    ctx, L, factorForLayer, worldScale,
                    canvasCenterX, canvasCenterY, pivotX, pivotY,
                    alpha, layerTransitions,
                    streetLamps, nightStrength, track,
                );
                if (debugOn) {
                    rmpMs = performance.now() - tRmp;
                    this.frameCompStats.rampSurfaceMs += rmpMs;
                }
                // E18.5 — shadow casters projected onto the tilted ramp
                // surface, strip-subdivided so each receiver layer slice
                // gets its own (cast - receiver) offset + parallax factor.
                if (light) {
                    let tRmpSh = 0;
                    if (debugOn) tRmpSh = performance.now();
                    this.drawShadowsForRamps(
                        ctx, L, factorForLayer, worldScale,
                        canvasCenterX, canvasCenterY, pivotX, pivotY,
                        alpha, layerTransitions, track, light, players,
                    );
                    if (debugOn) {
                        rmpShMs = performance.now() - tRmpSh;
                        this.frameCompStats.rampShadowMs += rmpShMs;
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
                this.drawShadowsForReceiver(
                    ctx, L, k, canvasCenterX, canvasCenterY, pivotX, pivotY,
                    alpha, surface, track, light, players,
                );
                if (debugOn) {
                    shMs = performance.now() - tSh;
                    this.frameCompStats.recvShadowMs += shMs;
                    this.frameCompStats.recvLayers++;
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
            const lvHalfW = this.canvasSizeRef.width / (2 * k);
            const lvHalfH = this.canvasSizeRef.height / (2 * k);
            const lvMinX = pivotX - lvHalfW, lvMaxX = pivotX + lvHalfW;
            const lvMinY = pivotY - lvHalfH, lvMaxY = pivotY + lvHalfH;
            for (const blob of blobs) {
                const a = blob.aabb;
                if (a[2] < lvMinX || a[0] > lvMaxX || a[3] < lvMinY || a[1] > lvMaxY) {
                    if (debugOn) mFillCull++;
                    continue;
                }
                if (blob.polygon.length < 3) continue;
                const path = this.getOrBuildBlobPath(blob);
                ctx.fillStyle = blob.fillCss;
                ctx.fill(path);
                ctx.lineWidth = 4;
                ctx.strokeStyle = blob.strokeCss;
                ctx.stroke(path);
                if (debugOn) {
                    mFillCount++;
                    mFillVerts += blob.polygon.length;
                }
            }
            if (debugOn) {
                const ms = performance.now() - mFillT0;
                this.frameMtnStats.fillMs += ms;
                this.frameMtnStats.fillCount += mFillCount;
                this.frameMtnStats.fillVerts += mFillVerts;
                this.frameMtnStats.fillCullable += mFillCull;
                this.lastFrameMtnPerLayer.push({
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
            const trails = this.trailsForLayerOrNull(L);
            if (trails) {
                let tTrl = 0;
                if (debugOn) tTrl = performance.now();
                // drawTo's viewX/viewY are world coords — compute the
                // visible rect in WORLD units for this layer's factor.
                // (At factor=1: matches the legacy -cam.position.* values.)
                const halfW = this.canvasSizeRef.width / (2 * k);
                const halfH = this.canvasSizeRef.height / (2 * k);
                trails.drawTo(
                    ctx,
                    pivotX - halfW,
                    pivotY - halfH,
                    halfW * 2,
                    halfH * 2,
                );
                if (debugOn) {
                    trlMs = performance.now() - tTrl;
                    this.frameCompStats.trailMs += trlMs;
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
                if (litCanvas) {
                    const composited = this.applyCarShadowToLitCanvas(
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
                            const cw = this.canvasSizeRef.width;
                            const ch = this.canvasSizeRef.height;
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
            if (streetLamps && streetLamps.length > 0) {
                if (light) {
                    this.drawStreetLampShadowsAtLayer(ctx, streetLamps, L, light, nightStrength);
                }
                this.drawStreetLampsAtLayer(ctx, streetLamps, L, nightStrength);
            }
            // E21.2 — render any collectibles whose layer matches L.
            // Drawn within this layer's parallax transform so the orb
            // tracks the road's perspective. After trails so the orb
            // sits visibly on top of any trail wash, before the next
            // layer's surface so any higher layer (bridge) can cover it.
            if (collectibles && collectibles.length > 0) {
                for (const orb of collectibles) {
                    if (orb.layer !== L) continue;
                    this.drawCollectibleOrb(ctx, orb.x, orb.y, tNow);
                }
            }
            ctx.restore();
            if (debugOn) {
                this.frameCompStats.layerIters++;
                this.lastFrameCompPerLayer.push({
                    L,
                    sfc: +sfcMs.toFixed(2),
                    rmp: +rmpMs.toFixed(2),
                    rmpSh: +rmpShMs.toFixed(2),
                    sh: +shMs.toFixed(2),
                    trl: +trlMs.toFixed(2),
                });
            }
        }
        ctx.globalAlpha = 1.0;

        if (debugOn && wantSnapshot) {
            this.debugLastSnapshotMs = tNow;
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
                trailLayers: [...this.trailsLayers()],
            });
            // P024 — per-layer shadow state, piggybacked on the same
            // 250ms throttle as frameSnapshot. Lets me grep the session
            // log to see which receivers PAINT vs SKIP vs empty.
            liveDebug.emit({
                t: tNow,
                kind: 'shadowStats',
                light: light ? { angle: +light.angle.toFixed(1), elevation: +light.elevation.toFixed(3) } : null,
                shadowStrength: +this.frameShadowStrength.toFixed(3),
                heightPerLayer: HEIGHT_PER_LAYER,
                stats: this.lastShadowStats.map(s => ({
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
                    fillMs: +this.frameMtnStats.fillMs.toFixed(2),
                    fillCount: this.frameMtnStats.fillCount,
                    fillVerts: this.frameMtnStats.fillVerts,
                    fillCullable: this.frameMtnStats.fillCullable,
                    shadowMs: +this.frameMtnStats.shadowMs.toFixed(2),
                    shadowCount: this.frameMtnStats.shadowCount,
                    shadowVerts: this.frameMtnStats.shadowVerts,
                    shadowCulled: this.frameMtnStats.shadowCulled,
                },
                perLayer: this.lastFrameMtnPerLayer,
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
                    surfaceMs: +this.frameCompStats.surfaceMs.toFixed(2),
                    rampSurfaceMs: +this.frameCompStats.rampSurfaceMs.toFixed(2),
                    rampShadowMs: +this.frameCompStats.rampShadowMs.toFixed(2),
                    recvShadowMs: +this.frameCompStats.recvShadowMs.toFixed(2),
                    trailMs: +this.frameCompStats.trailMs.toFixed(2),
                    mountainFillMs: +this.frameMtnStats.fillMs.toFixed(2),
                    mountainShadowMs: +this.frameMtnStats.shadowMs.toFixed(2),
                    rampTrailGLMs: +this.frameCompStats.rampTrailGLMs.toFixed(2),
                    rampTrailDrawn: this.frameCompStats.rampTrailDrawn,
                    rampTrailCulled: this.frameCompStats.rampTrailCulled,
                    layerIters: this.frameCompStats.layerIters,
                    recvLayers: this.frameCompStats.recvLayers,
                },
                perLayer: this.lastFrameCompPerLayer,
                particles: this.lastParticleStats,
            });
        }
    }

    private updatePopups(deltaMs: number): void {
        for (let i = this.popups.length - 1; i >= 0; i--) {
            this.popups[i].ageMs += deltaMs;
            if (this.popups[i].ageMs >= this.popups[i].durationMs) {
                this.popups.splice(i, 1);
            }
        }
    }

    private easeOutQuad(t: number): number {
        return 1 - (1 - t) * (1 - t);
    }

    private drawPopups(ctx: CanvasRenderingContext2D, players: { [key: string]: Player }): void {
        for (const popup of this.popups) {
            const player = players[popup.playerId];
            if (!player) continue;
            
            const progress = popup.ageMs / popup.durationMs;
            const opacity = 1 - progress;
            const yOffset = this.easeOutQuad(progress) * popup.rise;
            
            const scaleProgress = Math.min(popup.ageMs / 150, 1);
            const scale = popup.scalePunch - (popup.scalePunch - 1.0) * scaleProgress;
            
            const x = player.car.position.x;
            const y = player.car.position.y + popup.offsetY - yOffset;
            
            ctx.save();
            ctx.translate(x, y);
            ctx.scale(scale, scale);
            ctx.globalAlpha = opacity;
            
            const fontSize = 28;
            ctx.font = `bold ${fontSize}px sans-serif`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            
            ctx.strokeStyle = 'rgba(0, 0, 0, 0.8)';
            ctx.lineWidth = 3;
            ctx.strokeText(popup.text, 0, 0);
            
            ctx.fillStyle = popup.color;
            ctx.fillText(popup.text, 0, 0);
            
            ctx.restore();
        }
    }

    drawFrame(ctx: CanvasRenderingContext2D, args: DrawFrameArgs): void {
        const { localPlayer, players, showCheckpoints, lapCounter, track, worldScale, frameStepMs, trailRenderTimeMs, light, backgroundLayers } = args;
        const decorations = args.decorations ?? [];
        const localPlayerLayer = args.localPlayerLayer ?? 0;
        const deepBackground = args.deepBackground;
        // E21 — per-frame shadow strength (defaults to 1.0 if the
        // caller doesn't pass a day-cycle value). Read by both shadow
        // passes so night shadows can soften without changing their
        // shape.
        this.frameShadowStrength = args.shadowStrength ?? 1.0;
        this.deepBackgroundRenderer.preload(deepBackground);

        this.updatePopups(frameStepMs);

        // E15 follow-up — per-block frame timings when liveDebug is on.
        // Captured at every frame and emitted to liveDebug at ~4 Hz so we
        // can see which block dominates without spamming the log.
        const perfOn = liveDebug.enabled();
        const tStart = perfOn ? performance.now() : 0;
        const mark = perfOn ? () => performance.now() : () => 0;

        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.fillStyle = 'rgb(0, 0, 0)';
        ctx.fillRect(0, 0, this.canvasSizeRef.width, this.canvasSizeRef.height);

        ctx.setTransform(worldScale, 0, 0, worldScale, 0, 0);
        ctx.translate(Math.floor(this.camera.position.x), Math.floor(this.camera.position.y));

        const tBgStart = mark();
        // E07.7: deep parallax behind everything when on the configured layer.
        this.deepBackgroundRenderer.draw(
            ctx, this.camera,
            this.canvasSizeRef.width, this.canvasSizeRef.height, worldScale,
            deepBackground, localPlayerLayer,
        );

        // E20 — editable per-track background layers. When present
        // they replace the legacy preset background; otherwise fall
        // back to whatever preset was wired at construction.
        if (backgroundLayers && backgroundLayers.length > 0) {
            this.drawBackgroundLayers(ctx, backgroundLayers, worldScale);
        } else if (this.background) {
            this.background.draw(ctx, this.camera.position, {
                width: this.canvasSizeRef.width / worldScale,
                height: this.canvasSizeRef.height / worldScale
            });
        }
        const tBgEnd = mark();

        // Drain pending trail stamps onto the per-layer trails canvases.
        // E13.2 — each stamp goes to trailsForLayer(stamp.layer) so trails
        // on the bridge live separately from trails on the underpass.
        const debugTrailCounts: Record<number, number> = {};
        const debugOnForTrails = liveDebug.enabled();
        for (let id in players) {
            const player = players[id];
            const isLocalPlayer = player === localPlayer;
            const lastSampleMs = player.lastRemoteSampleMs;
            const baseCutoffTime =
                lastSampleMs !== null ? Math.min(lastSampleMs, trailRenderTimeMs) : trailRenderTimeMs;
            const cutoffTime = isLocalPlayer
                ? Number.POSITIVE_INFINITY
                : baseCutoffTime - REMOTE_TRAIL_LAG_MS;

            while (player.pendingTrailStamps.length > 0) {
                const nextStamp = player.pendingTrailStamps[0];
                const stampTime = nextStamp.tMs ?? Number.NEGATIVE_INFINITY;

                if (!isLocalPlayer && stampTime > cutoffTime) {
                    break;
                }

                const stamp = player.pendingTrailStamps.shift()!;
                const targetTrails = this.trailsForLayer(stamp.layer ?? 0);
                player.car.trail.drawStamp(targetTrails, stamp);
                if (debugOnForTrails && isLocalPlayer) {
                    const L = stamp.layer ?? 0;
                    debugTrailCounts[L] = (debugTrailCounts[L] ?? 0) + 1;
                }
            }
        }
        if (debugOnForTrails && Object.keys(debugTrailCounts).length > 0) {
            liveDebug.emit({
                t: performance.now(),
                kind: 'trailSummary',
                playerLayer: localPlayerLayer,
                counts: debugTrailCounts,
            });
        }

        const tTrailDrainEnd = mark();
        // E13.4 — composite renders surface and trails interleaved per
        // layer, so trails get covered by higher layers but revealed
        // alongside the surface when those layers fade.
        this.compositeTrack(ctx, track, localPlayer, localPlayerLayer ?? 0, args.frameStepMs, worldScale, args.layerTransitions, light, players, args.collectibles, args.nightStrength ?? 0, args.streetLamps);
        const tCompositeEnd = mark();

        // E19.4 — decoration shadows. Drawn BEFORE the decoration
        // itself (drawBelow next) so the sprite overlays its own shadow.
        // E19.5 — viewport for cull: world rect visible right now.
        if (decorations.length > 0 && light) {
            const viewport = {
                camX: -this.camera.position.x,
                camY: -this.camera.position.y,
                halfW: this.canvasSizeRef.width / (2 * worldScale),
                halfH: this.canvasSizeRef.height / (2 * worldScale),
            };
            this.decorationRenderer.drawShadows(ctx, decorations, light, viewport);
        }
        if (decorations.length > 0) {
            this.decorationRenderer.drawBelow(ctx, this.camera, decorations, localPlayerLayer);
        }

        // E25.3 — lamp day shadows moved into compositeTrack's per-layer
        // loop. Higher layers' road surfaces now paint over lower-layer
        // lamps automatically, fixing the bridge z-order.

        // Skip particles in fast mode
        const particleDebugOn = liveDebug.enabled();
        if (this.performanceMode === 'normal' && this.particleSystem) {
            // Pass the world-space view rect so off-screen particles
            // skip their per-particle radial-gradient allocation. The
            // rect's TOP-LEFT in world is `-camera.position` (same
            // convention Game.applyPhysicsStep uses for the update-side
            // viewRect — keep these aligned or the cull boundaries
            // disagree and particles pop in/out of existence while
            // still on screen).
            const pStats = this.particleSystem.draw(ctx, {
                x: -this.camera.position.x,
                y: -this.camera.position.y,
                w: this.canvasSizeRef.width / worldScale,
                h: this.canvasSizeRef.height / worldScale,
            });
            if (particleDebugOn) {
                this.lastParticleStats = {
                    smokeMs: +pStats.smokeMs.toFixed(2),
                    smokeDrawn: pStats.smokeDrawn,
                    sparkMs: +pStats.sparkMs.toFixed(2),
                    sparkDrawn: pStats.sparkDrawn,
                    total: +pStats.total.toFixed(2),
                };
            }
        } else if (particleDebugOn) {
            this.lastParticleStats = null;
        }
        const tDecorParticlesEnd = mark();

        // E15 follow-up — each car renders with the parallax factor of its
        // own layer, so a car on a higher layer (bridge) appears bigger
        // than a car on the road below, matching the per-layer surface
        // scaling done in compositeTrack.
        const cs = this.canvasSizeRef;
        const cam = this.camera.position;
        const carPivotX = cs.width / (2 * worldScale) - cam.x;
        const carPivotY = cs.height / (2 * worldScale) - cam.y;
        // KEEP IN SYNC with compositeTrack's perspective constants.
        const CAMERA_HEIGHT_CARS = 20;
        const MAX_FACTOR_CARS = 10;
        for (let id in players) {
            const player = players[id];
            // E18.1 — prefer the fractional renderLayer (updated each
            // frame by LayerTransitionController.apply); falls back to
            // the integer layer for cars not on a ramp this frame.
            const carLayer = player.car?.renderLayer ?? player.car?.layer ?? 0;
            const carDistance = CAMERA_HEIGHT_CARS - carLayer;
            const minDistance = CAMERA_HEIGHT_CARS / MAX_FACTOR_CARS;
            const f = carDistance < minDistance ? MAX_FACTOR_CARS : CAMERA_HEIGHT_CARS / carDistance;
            const k = worldScale * f;
            ctx.save();
            ctx.setTransform(
                k, 0, 0, k,
                Math.floor(cs.width / 2 - carPivotX * k),
                Math.floor(cs.height / 2 - carPivotY * k),
            );
            // E23.3 — draw the local player's ghost first, in the same
            // parallax transform as the live car, so any overlap is
            // won by the live car (which paints right after).
            if (player === localPlayer && args.ghostFrame) {
                this.drawGhost(ctx, args.ghostFrame, player.car);
            }
            player.car.render(ctx, light);
            // E29.4 — boost flash for remote players. The local boost
            // already self-renders via spawnPickupBurst; remotes only
            // see the broadcast `boosting` flag, so we draw a ring
            // around their car for the flash duration.
            if (player !== localPlayer) {
                const boostUntil = (player as any).remoteBoostUntilMs ?? 0;
                const remaining = boostUntil - Date.now();
                if (remaining > 0) {
                    const alpha = Math.min(1, remaining / 800);
                    ctx.save();
                    ctx.strokeStyle = `rgba(255, 220, 80, ${(0.45 * alpha).toFixed(3)})`;
                    ctx.lineWidth = 4 / k;
                    ctx.beginPath();
                    ctx.arc(player.car.position.x, player.car.position.y, 30 + 18 * (1 - alpha), 0, Math.PI * 2);
                    ctx.stroke();
                    ctx.restore();
                }
            }
            ctx.restore();
        }
        const tCarsEnd = mark();

        // E25.3 — street lamps moved into compositeTrack's per-layer
        // loop so a layer-1 bridge surface occludes layer-0 lamps
        // underneath it (the "Layer 0.9" effect the user wanted).

        if (decorations.length > 0) {
            this.decorationRenderer.drawAbove(ctx, this.camera, decorations, localPlayerLayer);
        }
        const tDecorAboveEnd = mark();

        this.drawPopups(ctx, players);

        if (showCheckpoints && lapCounter) {
            const lapState = lapCounter.getState();
            track.drawCheckpoints(ctx, {
                showIds: true,
                activated: lapState.activated
            });
        }

        ctx.setTransform(1, 0, 0, 1, 0, 0);

        // E21 — atmospheric multiply tint over the world. Paints AFTER
        // world + cars + decorations + checkpoints so the sunset glow /
        // night blue applies to everything you "see in the scene", but
        // BEFORE the HUD (minimap, scores) so UI stays readable.
        const atm = args.atmosphere;
        // Skip the fullscreen multiply when the tint is too weak to
        // visibly affect the scene (saves a 1600×900 GPU blend per
        // frame across the noon hour where alpha ≈ 0).
        if (atm && atm.a > 0.02) {
            ctx.save();
            ctx.globalCompositeOperation = 'multiply';
            ctx.globalAlpha = atm.a;
            ctx.fillStyle = `rgb(${atm.r | 0}, ${atm.g | 0}, ${atm.b | 0})`;
            ctx.fillRect(0, 0, cs.width, cs.height);
            ctx.restore();
        }

        ctx.drawImage(this.miniMap.ctx.canvas, this.miniMap.position.x, this.miniMap.position.y);
        const lapState = lapCounter?.getState();
        this.miniMap.draw(ctx, Object.values(players).map(player => player.car));
        if (lapState) {
            this.miniMap.drawCheckpointsMini(ctx, lapState.activated);
        }

        const scores = Object.values(players).map(p => ({
            name: p.name.slice(0, 8),
            best: p.score.highScore,
            current: p.score.driftScore,
            multiplier: p.score.multiplier || 1,
        })).sort((a, b) => b.best - a.best);
        this.ui.updateScores(scores);

        if (perfOn) {
            const tEnd = performance.now();
            // Accumulate per-frame totals; flush a summary every ~250ms
            // so the log stays readable. Always-running cost is just
            // performance.now() reads + array push (trivial).
            this.perfFrames.push({
                bg: tBgEnd - tBgStart,
                trailDrain: tTrailDrainEnd - tBgEnd,
                composite: tCompositeEnd - tTrailDrainEnd,
                decorParticles: tDecorParticlesEnd - tCompositeEnd,
                cars: tCarsEnd - tDecorParticlesEnd,
                decorAbove: tDecorAboveEnd - tCarsEnd,
                total: tEnd - tStart,
            });
            if (tEnd - this.perfLastFlushMs >= 250) {
                this.flushPerfSummary(tEnd);
            }
        }
    }

    // E15 follow-up — per-frame timings, flushed to liveDebug as 4 Hz
    // averages so I can see what dominates without spamming the log.
    private perfFrames: Array<{ bg: number; trailDrain: number; composite: number; decorParticles: number; cars: number; decorAbove: number; total: number }> = [];
    private perfLastFlushMs = 0;
    private flushPerfSummary(nowMs: number): void {
        if (this.perfFrames.length === 0) { this.perfLastFlushMs = nowMs; return; }
        const sums = { bg: 0, trailDrain: 0, composite: 0, decorParticles: 0, cars: 0, decorAbove: 0, total: 0 };
        const maxes = { ...sums };
        for (const f of this.perfFrames) {
            for (const k of Object.keys(sums) as (keyof typeof sums)[]) {
                sums[k] += f[k];
                if (f[k] > maxes[k]) maxes[k] = f[k];
            }
        }
        const n = this.perfFrames.length;
        const avg: Record<string, number> = {};
        const max: Record<string, number> = {};
        for (const k of Object.keys(sums) as (keyof typeof sums)[]) {
            avg[k] = +(sums[k] / n).toFixed(2);
            max[k] = +maxes[k].toFixed(2);
        }
        liveDebug.emit({
            t: nowMs,
            kind: 'perfFrame',
            frames: n,
            avgMs: avg,
            maxMs: max,
        });
        this.perfFrames.length = 0;
        this.perfLastFlushMs = nowMs;
    }
}
