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
import { JitterDiagnostics } from "./diagnostics/JitterDiagnostics";
import { PerfProfiler } from "./diagnostics/PerfProfiler";
import { PopupRenderer } from "./PopupRenderer";
import { liveDebug } from "../debug/LiveDebugStream";
import { LayerTransitionController } from "../race/LayerTransitionController";
import type { MountainBlob } from "../editor/mountainMetaball";
import { convexHull } from "./convexHull";
import { ShadowRenderer } from "./ShadowRenderer";
import { StreetLampRenderer } from "./StreetLampRenderer";
import { generateStarfield } from "../runtime/proceduralStarfield";

// P123 — procedural background sprites. Generated once per URL and cached
// by the caller. Returns undefined if the URL isn't a known scheme.
//
// P124 — supports `?d=NUM` query string to override the per-variant
// default density without minting a new variant. Example sprite values:
//   proc:starfield-rich         → density 1.0  (4 galaxies + ~17k stars)
//   proc:starfield-lo           → density 0.18 (no galaxies, ~3k stars)
//   proc:starfield-lo?d=0.40    → density 0.40 (~7k stars)
//   proc:starfield-rich?d=0.30  → galaxies kept, sparser star field
function generateProceduralBgSprite(src: string): HTMLCanvasElement | undefined {
    const SIZE = 1024;
    // Split off optional query string. Hand-parsed (no URL ctor) because
    // `proc:` isn't a registered scheme so URL() throws on some browsers.
    const qIdx = src.indexOf('?');
    const base = qIdx < 0 ? src : src.slice(0, qIdx);
    const query = qIdx < 0 ? '' : src.slice(qIdx + 1);
    let densityOverride: number | undefined;
    for (const pair of query.split('&')) {
        const [k, v] = pair.split('=');
        if (k === 'd') {
            const n = parseFloat(v);
            if (Number.isFinite(n) && n >= 0) densityOverride = n;
        }
    }
    switch (base) {
        case 'proc:starfield-rich':
            return generateStarfield({
                size: SIZE, seed: 1337, includeGalaxies: true,
                density: densityOverride ?? 1.0,
            });
        case 'proc:starfield-lo':
            return generateStarfield({
                size: SIZE, seed: 4242, includeGalaxies: false,
                density: densityOverride ?? 0.18,
            });
        default:
            return undefined;
    }
}
import { RampRenderer } from "./RampRenderer";
import { CompositeRenderer } from "./CompositeRenderer";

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

// E35.1 — convexHull moved to ./convexHull.ts (reused by ShadowRenderer).

/** P024 — per-layer shadow stat exposed to the debug HUD + session log. */
export interface ShadowStat {
    L: number;
    skipped: boolean;            // true = early-exited (no caster above L)
    hasStaticCaster: boolean;
    hasDynamicCaster: boolean;
    added: boolean;              // true = path had geometry to fill
    alpha: number;               // final composite alpha (0 when skipped)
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
    /**
     * E47 — layer at which the per-layer composite splits to draw the car
     * (E46 occlusion). Defaults to `localPlayerLayer`; on a ramp it is the
     * ramp's HIGH layer so the car stays ON the ramp surface in both
     * directions. Distinct from `localPlayerLayer` (which still drives the
     * fade gate + decoration occlusion).
     */
    carOcclusionLayer?: number;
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
    private layerCanvases: Map<number, import('./types').LayerSurface> | null = null;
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
        layersCulled: 0,     // P127 — # layers skipped by the whole-layer viewport cull
        recvLayers: 0,       // # receiver layers where shadow pass ran
        rampTrailGLMs: 0,    // E22.4 — total time inside the GL ramp-trail pass
        rampTrailDrawn: 0,   // E22.4 — # ramps actually GPU-drawn (post-cull, post-cap)
        rampTrailCulled: 0,  // E22.4 — # ramps skipped by viewport cull or max-N cap
        glMs: 0,             // S44.2 — wall-clock inside the GL chain (incl. final blit)
        glTextureUploads: 0, // S44.2 — # texture (re)uploads this frame
        // E62.7 — bytes uploaded to the GPU this frame, by what they are.
        glUploadBytes: { trailTile: 0, scratch: 0, roadSurface: 0, lighting: 0, shadow: 0, other: 0 },
        glFrames: 0,         // S44.2 — 1 when the frame used the GL chain
    };
    // S44.2 — GL composite chain (lazy; null until the flag requests
    // it). `glChainFailed` latches permanent unusability so we stop
    // re-constructing every frame.
    private glChain: import('./gl/GLCompositeChain').GLCompositeChain | null = null;
    private glChainFailed = false;
    // S44.2 — lifetime count of frames composited via the GL chain
    // (NOT debug-gated; the parity probe asserts it advanced).
    private glFramesTotal = 0;
    // Stable callback identity for TiledCanvas.setTilePaintListener.
    private glTileDirtyCb = (tile: HTMLCanvasElement): void => {
        this.glChain?.markDirty(tile);
    };
    private lastFrameCompPerLayer: Array<{ L: number; sfc: number; rmp: number; rmpSh: number; sh: number; trl: number }> = [];
    // P053 — particle pass breakdown (smoke + spark, set by ParticleSystem.draw).
    private lastParticleStats: { smokeMs: number; smokeDrawn: number; sparkMs: number; sparkDrawn: number; total: number } | null = null;
    // E35.1 — jitter ring + 'J' hotkey + continuous stream live in
    // their own diagnostic module now. WorldRenderer calls
    // `jitter.capture(entry, debugOn, tNow)` once per render frame.
    private readonly jitter = new JitterDiagnostics();
    private jitterLastRenderT = 0;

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
        // E45.3 — hole rings (sliced-model features) are wound opposite
        // to the outer ring, so extra subpaths carve holes under the
        // default nonzero fill rule. Mountains never set `holes`.
        if (blob.holes) {
            for (const hole of blob.holes) {
                if (hole.length < 3) continue;
                path.moveTo(hole[0][0], hole[0][1]);
                for (let i = 1; i < hole.length; i++) path.lineTo(hole[i][0], hole[i][1]);
                path.closePath();
            }
        }
        blob.path = path;
        return path;
    }
    private miniMap: MiniMap;
    private ui: WorldRendererDeps['ui'];
    private canvasSizeRef: Dimensions;
    // E35.2 — lap-time delta popups moved to PopupRenderer.
    private readonly popups = new PopupRenderer();
    private readonly decorationRenderer = new DecorationRenderer();
    private readonly deepBackgroundRenderer = new DeepBackgroundRenderer();
    // E20 — sprite cache for editable background pattern layers.
    // P123 — widened to accept procedurally generated canvases for the
    // `proc:` URL scheme (e.g. `proc:starfield-rich`).
    private readonly bgLayerSprites = new Map<string, HTMLImageElement | HTMLCanvasElement>();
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
    // E35.1 — shadow pass.
    private shadowRenderer = new ShadowRenderer(this);
    // E35.2 — street-lamp pass.
    private streetLampRenderer = new StreetLampRenderer(this);
    // E35.3 — ramp / warp surface pass.
    private rampRenderer = new RampRenderer(this);
    // E35.4 — per-frame composite pass.
    private compositeRenderer = new CompositeRenderer(this);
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

    setLayerCanvases(map: Map<number, import('./types').LayerSurface> | null): void {
        this.layerCanvases = map;
        // S44.2 — surfaces changed: drop cached GL textures so the new
        // canvases upload fresh on the next chain frame.
        this.glChain?.clearTextureCache();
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

    addTimeDeltaPopup(args: { playerId: string; offsetY: number; text: string; color: string }): void {
        this.popups.add(args);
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
                const srcW = img instanceof HTMLCanvasElement ? img.width  : (img?.naturalWidth  ?? 0);
                const srcH = img instanceof HTMLCanvasElement ? img.height : (img?.naturalHeight ?? 0);
                const ready = !!img && (img instanceof HTMLCanvasElement ? srcW > 0 : (img.complete && srcW > 0));
                if (img && ready) {
                    const scale = layer.tileScale ?? 1;
                    const tileW = srcW * scale;
                    const tileH = srcH * scale;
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
        surface: import('./types').LayerSurface,
        track: Track,
        light: { angle: number; elevation: number },
        players?: { [key: string]: Player },
        glChain?: import('./gl/GLCompositeChain').GLCompositeChain | null,
        layerTransitions?: LayerTransitionController,
    ): void {
        this.shadowRenderer.drawShadowsForReceiver(ctx, L, k, canvasCenterX, canvasCenterY, pivotX, pivotY, layerAlpha, surface, track, light, players, glChain, layerTransitions);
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
        this.streetLampRenderer.drawStreetLamps(ctx, lamps, nightStrength, worldScale, canvasW, canvasH, carPivotX, carPivotY);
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
        this.streetLampRenderer.drawStreetLampShadows(ctx, lamps, light, nightStrength);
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
        part: 'all' | 'posts' | 'glow' = 'all',
    ): void {
        this.streetLampRenderer.drawStreetLampsAtLayer(ctx, lamps, layer, nightStrength, part);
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
        this.streetLampRenderer.drawStreetLampShadowsAtLayer(ctx, lamps, layer, light, nightStrength);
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
        return this.shadowRenderer.applyCarShadowToLitCanvas(lit, receiverLayer, localPlayer, streetLamps, track);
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
        this.rampRenderer.drawRampSurfaces(ctx, receiverLayer, factorForLayer, worldScale, canvasCenterX, canvasCenterY, pivotX, pivotY, layerAlpha, layerTransitions, streetLamps, nightStrength, track);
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
        this.shadowRenderer.drawShadowsForRamps(ctx, receiverLayerL, factorForLayer, worldScale, canvasCenterX, canvasCenterY, pivotX, pivotY, layerAlpha, layerTransitions, track, light, players);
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
        this.shadowRenderer.drawShadowsForOneRamp(ctx, ramp, poly, lo, hi, factorForLayer, worldScale, canvasCenterX, canvasCenterY, pivotX, pivotY, layerAlpha, track, light, players);
    }

    private ensureBgSpriteLoaded(src: string): HTMLImageElement | HTMLCanvasElement | undefined {
        const existing = this.bgLayerSprites.get(src);
        if (existing) return existing;
        // P123 — `proc:` URLs route to in-process generators instead of
        // network. Currently used by the starfield preset.
        if (src.startsWith('proc:')) {
            const canvas = generateProceduralBgSprite(src);
            if (canvas) {
                this.bgLayerSprites.set(src, canvas);
                return canvas;
            }
            // eslint-disable-next-line no-console
            console.warn(`[bg-sprite] unknown procedural URL: ${src}`);
            return undefined;
        }
        const img = new Image();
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

    private compositeTrack(ctx: CanvasRenderingContext2D, track: Track, localPlayer: Player | undefined, localPlayerLayer: number, frameStepMs: number, worldScale: number = 1, layerTransitions?: LayerTransitionController, light?: { angle: number; elevation: number }, players?: { [key: string]: Player }, collectibles?: readonly import('../collectibles/spawn').Collectible[], nightStrength: number = 0, streetLamps?: readonly import('../decor/streetLamps').StreetLamp[], overlayAtCarLayer?: (octx: CanvasRenderingContext2D) => void, splitLayer?: number): void {
        this.compositeRenderer.compositeTrack(ctx, track, localPlayer, localPlayerLayer, frameStepMs, worldScale, layerTransitions, light, players, collectibles, nightStrength, streetLamps, overlayAtCarLayer, splitLayer);
    }

    /**
     * E46 — draw every player's car with its own per-layer parallax
     * factor. Extracted verbatim from drawFrame so it can run as the
     * car-layer overlay injected into compositeTrack (cars draw between
     * the below-car and above-car layer segments). Behavior unchanged.
     */
    private drawCars(
        ctx: CanvasRenderingContext2D,
        players: { [key: string]: Player },
        localPlayer: Player | undefined,
        ghostFrame: DrawFrameArgs['ghostFrame'],
        worldScale: number,
        light?: { angle: number; elevation: number },
    ): void {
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
        for (const id in players) {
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
            if (player === localPlayer && ghostFrame) {
                this.drawGhost(ctx, ghostFrame, player.car);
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
    }

    // E35.2 — popup state + draw moved to PopupRenderer; the per-frame
    // tick + draw are called via `this.popups.update/draw` below.

    drawFrame(ctx: CanvasRenderingContext2D, args: DrawFrameArgs): void {
        const { localPlayer, players, showCheckpoints, lapCounter, track, worldScale, frameStepMs, trailRenderTimeMs, light, backgroundLayers } = args;
        const decorations = args.decorations ?? [];
        const localPlayerLayer = args.localPlayerLayer ?? 0;
        // E47 — occlusion split point (ramp-aware); defaults to the car layer.
        const carOcclusionLayer = args.carOcclusionLayer ?? localPlayerLayer;
        const deepBackground = args.deepBackground;
        // E21 — per-frame shadow strength (defaults to 1.0 if the
        // caller doesn't pass a day-cycle value). Read by both shadow
        // passes so night shadows can soften without changing their
        // shape.
        this.frameShadowStrength = args.shadowStrength ?? 1.0;
        this.deepBackgroundRenderer.preload(deepBackground);

        this.popups.update(frameStepMs);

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
        // E46 — the car + ground overlay (decoration shadows, drawBelow,
        // particles, cars) is INJECTED into the composite at the local
        // car's layer, so higher track/bridge/model layers paint OVER
        // the car (with their existing fade alpha → bridge stays
        // semi-transparent). When the car is on the top layer the overlay
        // fires after the full composite — identical to the pre-E46 order.
        let ovDecorParticlesMs = 0;
        let ovCarsMs = 0;
        const particleDebugOn = liveDebug.enabled();
        const overlayAtCarLayer = (octx: CanvasRenderingContext2D) => {
            const d0 = mark();
            // E19.4 — decoration shadows. Drawn BEFORE the decoration
            // sprite (drawBelow next) so the sprite overlays its own shadow.
            // E19.5 — viewport for cull: world rect visible right now.
            if (decorations.length > 0 && light) {
                const viewport = {
                    camX: -this.camera.position.x,
                    camY: -this.camera.position.y,
                    halfW: this.canvasSizeRef.width / (2 * worldScale),
                    halfH: this.canvasSizeRef.height / (2 * worldScale),
                };
                this.decorationRenderer.drawShadows(octx, decorations, light, viewport);
            }
            if (decorations.length > 0) {
                this.decorationRenderer.drawBelow(octx, this.camera, decorations, localPlayerLayer);
            }
            // Skip particles in fast mode. Pass the world-space view rect
            // so off-screen particles skip their per-particle radial-
            // gradient allocation (TOP-LEFT in world = -camera.position,
            // matching Game.applyPhysicsStep's update-side viewRect).
            if (this.performanceMode === 'normal' && this.particleSystem) {
                const pStats = this.particleSystem.draw(octx, {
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
            const d1 = mark();
            this.drawCars(octx, players, localPlayer, args.ghostFrame, worldScale, light);
            const c1 = mark();
            ovDecorParticlesMs += d1 - d0;
            ovCarsMs += c1 - d1;
        };
        this.compositeTrack(ctx, track, localPlayer, localPlayerLayer ?? 0, args.frameStepMs, worldScale, args.layerTransitions, light, players, args.collectibles, args.nightStrength ?? 0, args.streetLamps, overlayAtCarLayer, carOcclusionLayer);
        const tCompositeEnd = mark();

        // E25.3 — lamp day shadows + street lamps render inside
        // compositeTrack's per-layer loop, so higher surfaces occlude
        // lower-layer lamps automatically.

        // E07 — canopies / bridge-undersides draw OVER the car when their
        // aboveLayer exceeds the car's layer. Stays last (above the
        // above-car track layers too).
        if (decorations.length > 0) {
            this.decorationRenderer.drawAbove(ctx, this.camera, decorations, localPlayerLayer);
        }
        const tDecorAboveEnd = mark();

        this.popups.draw(ctx, players);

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
            ctx.fillRect(0, 0, this.canvasSizeRef.width, this.canvasSizeRef.height);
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
            this.perfProfiler.record({
                bg: tBgEnd - tBgStart,
                trailDrain: tTrailDrainEnd - tBgEnd,
                // E46 — the decor/particle/car overlay now runs INSIDE
                // compositeTrack (injected at the car layer); its sub-
                // timings are captured separately and subtracted so
                // `composite` stays pure layer-compositing time.
                composite: (tCompositeEnd - tTrailDrainEnd) - ovDecorParticlesMs - ovCarsMs,
                decorParticles: ovDecorParticlesMs,
                cars: ovCarsMs,
                decorAbove: tDecorAboveEnd - tCompositeEnd,
                total: tEnd - tStart,
            }, tEnd);
        }
    }

    // E35.3 — per-frame phase timings moved to PerfProfiler.
    private readonly perfProfiler = new PerfProfiler();
}
