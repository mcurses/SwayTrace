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

// Render remote trails slightly behind the interpolated car position so we never draw future stamps.
const REMOTE_TRAIL_LAG_MS = REMOTE_INTERPOLATION_DELAY_MS;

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
     * uses it to route drawStamp calls by stamp.layer and to render each
     * layer's trails between that layer's surface and the next layer up.
     */
    trailsForLayer: (layer: number) => TiledCanvas;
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
}

export class WorldRenderer {
    private camera: Camera;
    private background: Background | null;
    private trackCtx: CanvasRenderingContext2D;
    // E11.1: optional per-layer canvases. When present, the per-frame
    // composite iterates them and applies dynamic alpha to higher-than-
    // player layers so bridges fade as the player approaches from below.
    private layerCanvases: Map<number, HTMLCanvasElement> | null = null;
    // E11.1: per-layer alpha smoothed across frames. Lerping prevents the
    // bridge from snapping between fade-alpha and 1.0 when the car
    // crosses the bridge polygon boundary (entry/exit blink).
    private layerAlphaState: Map<number, number> = new Map();
    // E11.1: per-layer "was on this layer at this performance.now()" timestamp.
    // Used to suppress the approach-fade for a short window after exit,
    // so the bridge doesn't briefly dim as the player drives off it.
    private layerLastOnAt: Map<number, number> = new Map();
    // E13.2 — per-layer trails accessors (provided by Game).
    private trailsForLayer: (layer: number) => TiledCanvas;
    private trailsLayers: () => Iterable<number>;
    private particleSystem: ParticleSystem;
    private miniMap: MiniMap;
    private ui: WorldRendererDeps['ui'];
    private canvasSizeRef: Dimensions;
    private popups: TimeDeltaPopup[] = [];
    private readonly decorationRenderer = new DecorationRenderer();
    private readonly deepBackgroundRenderer = new DeepBackgroundRenderer();
    private performanceMode: 'normal' | 'fast' = 'normal';

    constructor(deps: WorldRendererDeps) {
        this.camera = deps.camera;
        this.background = deps.background;
        this.trackCtx = deps.trackCtx;
        this.trailsForLayer = deps.trailsForLayer;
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
    }

    /**
     * E13.6 — Clear per-layer alpha state and post-exit suppression history.
     * Used by visual-probe harness for test isolation; production wouldn't
     * normally call this.
     */
    resetLayerStates(): void {
        this.layerAlphaState.clear();
        this.layerLastOnAt.clear();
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
     * E11.1 — Composite the track. With per-layer canvases we draw layers
     * in ascending order, lerping alpha of higher-than-player layers from
     * 1.0 → MIN_ALPHA as the local player gets within FADE_START world
     * units of any chunk on that layer. Falls back to the legacy single
     * full canvas when no per-layer canvases are set (older paths /
     * tests / spectator).
     */
    private compositeTrack(ctx: CanvasRenderingContext2D, track: Track, localPlayer: Player | undefined, localPlayerLayer: number, frameStepMs: number, worldScale: number = 1): void {
        const FADE_START = 200; // ~10 car lengths (car length ≈ 20)
        const FADE_END = 0;
        const MIN_ALPHA = 0.35;
        // Smoothing rate: alpha is allowed to change up to this many units
        // per ms. With ALPHA_PER_MS = 0.004, a 0.65 swing takes ~160 ms —
        // enough to hide the entry/exit snap without being sluggish.
        const ALPHA_PER_MS = 0.004;

        if (!this.layerCanvases || this.layerCanvases.size === 0) {
            ctx.drawImage(this.trackCtx.canvas, 0, 0);
            return;
        }

        const layers = track.getUsedRenderLayers();
        const px = localPlayer?.car?.position?.x ?? null;
        const py = localPlayer?.car?.position?.y ?? null;
        const maxStep = ALPHA_PER_MS * Math.max(0, frameStepMs);
        const now = performance.now();
        // Window in which we stay opaque after leaving a layer — long
        // enough that by the time the suppression lifts, the car has
        // moved past FADE_START so the bridge wouldn't dim anyway.
        const POST_EXIT_SUPPRESS_MS = 2000;

        // Stamp the layer the car is currently on so we can suppress
        // the approach-fade on that layer for a short window post-exit.
        this.layerLastOnAt.set(localPlayerLayer, now);

        // Pre-check: does the player's current layer have a chunk at the
        // car's XY? Only then is there a "lower road" worth revealing
        // beneath a higher chunk — otherwise the higher chunk is a ramp
        // or standalone surface, not a bridge-over-road, and fading it
        // would just make the ramp the player is driving onto disappear.
        const lowerHasRoadHere = px !== null && py !== null
            ? track.distanceToLayerChunks(px, py, localPlayerLayer) <= FADE_END
            : false;

        const vx = localPlayer?.car?.velocity?.x ?? 0;
        const vy = localPlayer?.car?.velocity?.y ?? 0;

        for (const L of layers) {
            const surface = this.layerCanvases.get(L);
            if (!surface) continue;
            let targetAlpha = 1.0;
            const recentlyOn = (now - (this.layerLastOnAt.get(L) ?? -Infinity)) < POST_EXIT_SUPPRESS_MS;
            if (L > localPlayerLayer && px !== null && py !== null && !recentlyOn && lowerHasRoadHere) {
                const d = track.distanceToLayerChunks(px, py, L);
                if (d >= FADE_START) {
                    targetAlpha = 1.0;
                } else if (d <= FADE_END) {
                    // E13.6 — Inside the higher polygon. Distinguish a
                    // REAL bridge crossing (centerlines perpendicular —
                    // layer-1 ribbon passes OVER layer-0 ribbon at this
                    // XY) from a RAMP/transition (centerlines parallel —
                    // layer-0 ribbon flows INTO layer-1 ribbon). Pure
                    // geometry; no velocity → no flicker when stationary
                    // or turning under the bridge.
                    const isRealCrossing = track.isUnderRealBridgeCrossing(px, py, localPlayerLayer, L);
                    targetAlpha = isRealCrossing ? MIN_ALPHA : 1.0;
                } else {
                    // E12.3 — Approach zone (0 < d < FADE_START): use
                    // velocity-based lookahead to predict whether the
                    // player is heading onto this layer (ramp) or under
                    // it (underpass).
                    const ahead = track.lookAheadLayer(px, py, vx, vy, 10);
                    const headingOntoHigher = ahead !== null && ahead >= L;
                    if (headingOntoHigher) {
                        targetAlpha = 1.0;
                    } else {
                        targetAlpha = MIN_ALPHA + (1.0 - MIN_ALPHA) * ((d - FADE_END) / (FADE_START - FADE_END));
                    }
                }
            }
            const current = this.layerAlphaState.get(L) ?? targetAlpha;
            let next = targetAlpha;
            if (maxStep > 0) {
                const delta = targetAlpha - current;
                const clamped = Math.max(-maxStep, Math.min(maxStep, delta));
                next = current + clamped;
            }
            this.layerAlphaState.set(L, next);
            ctx.globalAlpha = next;
            ctx.drawImage(surface, 0, 0);
            // E13.7 — Draw this layer's trails immediately after its
            // surface, so the NEXT layer's surface (when opaque) covers
            // them — making "trails under a bridge are hidden by the
            // opaque bridge" fall out naturally. When the higher layer
            // is faded for the under-bridge case, surface(L+1) only
            // partially covers trails(L) at its fade alpha, so the
            // under-bridge trails show through the translucent bridge
            // (which is the desired 2.5D semantics).
            const trails = this.trailsForLayer(L);
            if (trails) {
                trails.drawTo(
                    ctx,
                    -this.camera.position.x,
                    -this.camera.position.y,
                    this.canvasSizeRef.width / worldScale,
                    this.canvasSizeRef.height / worldScale,
                );
            }
        }
        ctx.globalAlpha = 1.0;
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
        const { localPlayer, players, showCheckpoints, lapCounter, track, worldScale, frameStepMs, trailRenderTimeMs } = args;
        const decorations = args.decorations ?? [];
        const localPlayerLayer = args.localPlayerLayer ?? 0;
        const deepBackground = args.deepBackground;
        this.deepBackgroundRenderer.preload(deepBackground);

        this.updatePopups(frameStepMs);

        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.fillStyle = 'rgb(0, 0, 0)';
        ctx.fillRect(0, 0, this.canvasSizeRef.width, this.canvasSizeRef.height);

        ctx.setTransform(worldScale, 0, 0, worldScale, 0, 0);
        ctx.translate(Math.floor(this.camera.position.x), Math.floor(this.camera.position.y));

        // E07.7: deep parallax behind everything when on the configured layer.
        this.deepBackgroundRenderer.draw(
            ctx, this.camera,
            this.canvasSizeRef.width, this.canvasSizeRef.height, worldScale,
            deepBackground, localPlayerLayer,
        );

        if (this.background) {
            this.background.draw(ctx, this.camera.position, {
                width: this.canvasSizeRef.width / worldScale,
                height: this.canvasSizeRef.height / worldScale
            });
        }

        // Drain pending trail stamps onto the per-layer trails canvases.
        // E13.2 — each stamp goes to trailsForLayer(stamp.layer) so trails
        // on the bridge live separately from trails on the underpass.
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
            }
        }

        // E13.4 — composite renders surface and trails interleaved per
        // layer, so trails get covered by higher layers but revealed
        // alongside the surface when those layers fade.
        this.compositeTrack(ctx, track, localPlayer, localPlayerLayer ?? 0, args.frameStepMs, worldScale);

        if (decorations.length > 0) {
            this.decorationRenderer.drawBelow(ctx, this.camera, decorations, localPlayerLayer);
        }

        // Skip particles in fast mode
        if (this.performanceMode === 'normal' && this.particleSystem) {
            this.particleSystem.draw(ctx);
        }

        for (let id in players) {
            const player = players[id];
            player.car.render(ctx);
        }

        if (decorations.length > 0) {
            this.decorationRenderer.drawAbove(ctx, this.camera, decorations, localPlayerLayer);
        }

        this.drawPopups(ctx, players);

        if (showCheckpoints && lapCounter) {
            const lapState = lapCounter.getState();
            track.drawCheckpoints(ctx, { 
                showIds: true, 
                activated: lapState.activated 
            });
        }

        ctx.setTransform(1, 0, 0, 1, 0, 0);
        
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
    }
}
