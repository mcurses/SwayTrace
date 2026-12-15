import { DayCycleManager } from "./runtime/DayCycleManager";
import { HotkeyManager } from "./runtime/HotkeyManager";
import { mountDayCycleHUDIfDebug } from "./runtime/ui/DayCycleHUD";
import Car from "./components/Car/Car";
import {Dimensions, gaussianRandom, loadImage, lerp, clamp} from "./utils/Utils";
import {InputController, InputType} from "./InputController";
import { isTouchDevice } from "./runtime/MobileEnv";
import Track from "./components/Playfield/Track";
import MiniMap from "./components/Playfield/MiniMap";
import Camera from "./components/Camera/Camera";
import Player, { TrailStamp } from "./components/Player/Player";
import { NetworkController } from "./net/NetworkController";
import { SessionClient } from "./net/SessionClient";
import { SessionPoseManager, applySpawnTo, startLineSpawn } from "./runtime/SessionPoseManager";
import { TrackLifecycle } from "./runtime/TrackLifecycle";
import { GameLoopDriver } from "./runtime/GameLoopDriver";
import { RoomController } from "./net/RoomController";
import { RaceController } from "./race/RaceController";
import { carForPolicy } from "./race/carPolicy";
import { bootstrapAuthFromUrl, fetchMe } from "./net/AuthClient";
import { trackToPublishOnBoot } from "./editor/publishedLinks";
import type { RoomSummary } from "./net/SessionClient";
import { VisualEffectsController } from "./render/VisualEffectsController";
import { PlayerManager } from "./players/PlayerManager";
import Score from "./components/Score/Score";
import CarData from "./components/Car/CarData";
import TrackData from "./components/Playfield/TrackData";
import Background from "./components/Playfield/Background";
import {CarType} from "./components/Car/CarType";
import Vector from "./utils/Vector";
import Session from "./components/Session/Session";
import BackgroundData, { BACKGROUND_IMAGE_SOURCES } from "./components/Playfield/BackgroundData";
import TiledCanvas from "./utils/TiledCanvas";
import { Snapshot } from "./net/SnapshotBuffer";
import { ParticleSystem } from "./particles/ParticleSystem";
import { CollectibleController } from "./collectibles/CollectibleController";
import { COLLECTIBLES_ENABLED } from "./collectibles/config";
import { LapCounter } from "./race/LapCounter";
import { GhostController } from "./race/GhostController";
import { ModeManager, Mode } from "./mode/ModeManager";
import { EditorManager } from "./mode/EditorManager";
import { PlayModeController } from "./mode/PlayModeController";
import ModeCoordinator from "./mode/ModeCoordinator";
import { EditorState } from "./editor/EditorState";
import { EditorViewport } from "./editor/EditorViewport";
import { EditorPath } from "./editor/EditorPath";
import { BoundsGenerator } from "./editor/BoundsGenerator";
import { EditorChromeAdapter as EditorUI } from "./editor/react/EditorChromeAdapter";
import { Serializer } from "./editor/Serializer";
import { Integrations } from "./editor/Integrations";
import { bootstrapSharedTrackFromUrl, ensureTrackAvailableLocally } from "./runtime/SharedTrackLoader";
import { FIRST_VISIT_FALLBACK_TRACK, FIRST_VISIT_TRACK } from "./components/Session/firstVisitDefaults";
import { RoomTrackFollower } from "./runtime/RoomTrackFollower";
import type { TrackDecoration } from "./editor/EditorState";
import { LayerTransitionController } from "./race/LayerTransitionController";
// E36.1 — resolveLight now lives behind DayCycleManager.loadLightForTrack.
// E36.5 — track-load helpers (loadDecorations/Deep/Background, chunkByLayer,
// etc) now used inside runtime/TrackLifecycle, not directly in Game.
import {EDITOR_GRID_SIZE, EDITOR_TO_WORLD_SCALE} from "./config/Scale";
import { mountUI } from "./ui/mount";
import { GameLoop } from "./core/GameLoop";
import { Scheduler } from "./core/Scheduler";
import { STEP_MS, MAX_STEPS, ZOOM_MIN_RELATIVE, SPEED_FOR_MIN_ZOOM, ZOOM_SMOOTH } from "./config/GameConfig";
import { ZoomController } from "./render/ZoomController";
import { WorldRenderer } from "./render/WorldRenderer";
import { createTrackBundleFromBestLap } from "./race/BestLapTrackGenerator";
import EventBus from "./runtime/events/EventBus";
import { GameEventBus, GameEvents } from "./runtime/events/GameEvents";
import GameState from "./runtime/state/GameState";
import { DEFAULT_CANVAS_VISIBLE_FACTOR, DEFAULT_MAP_SIZE, DEFAULT_MINIMAP_SIZE, DEFAULT_PLAYER_NAME, SCHEDULER_INTERVALS } from "./config/RuntimeConfig";

export interface GameRuntimeServices {
    eventBus?: GameEventBus;
    state?: GameState;
}

// P064 — `?noDaytime=1` URL param sets the runtime flag at startup,
// suppressing shadow + atmosphere passes for the rest of the session.
// Also toggleable mid-session via DevTools (`window.__SWAYTRACE_NODAYTIME__`).
if (typeof window !== 'undefined') {
    try {
        const p = new URLSearchParams(window.location.search);
        if (p.get('noDaytime') === '1') {
            (window as unknown as { __SWAYTRACE_NODAYTIME__?: boolean }).__SWAYTRACE_NODAYTIME__ = true;
        }
    } catch (_) { /* ignore */ }
}

// P099 — `?time=HHMM` pins the day cycle. Parser lives in its own
// module so it's testable without importing Game.ts (which pulls in
// @mantine/core CSS via the editor adapter chain).
import { parseTimeQueryParam } from './runtime/parseTimeQueryParam';

class Game {
    canvasSize: Dimensions;
    miniMapDimensions: Dimensions;
    mapSize: Dimensions;
    layer1: HTMLImageElement;
    layer2: HTMLImageElement;
    car: Car;
    ctx: CanvasRenderingContext2D;
    canvas: HTMLCanvasElement;
    inputController: InputController;
    track: Track;
    camera: Camera;
    miniMap: MiniMap;
    net: NetworkController;
    private effects: VisualEffectsController;
    playerManager: PlayerManager;


    lastTimestamp: number = 0;
    private trackCanvas: HTMLCanvasElement;
    private trackCtx: CanvasRenderingContext2D;
    // E11.1: per-layer pre-rendered surfaces. WorldRenderer composites them
    // with dynamic alpha so a bridge fades semi-transparent when the local
    // player drives near it from below.
    private trackLayerCanvases: Map<number, import('./render/types').LayerSurface> | null = null;
    private miniMapCanvas: HTMLCanvasElement;
    private miniMapCtx: CanvasRenderingContext2D;
    // E13.2 — per-layer trails canvases (lazy-created on first emission per layer).
    // Was single `trails: TiledCanvas`; now keyed by car.layer so the bridge
    // alpha fade no longer fights the trails-wash overpaint.
    private trailsByLayer: Map<number, TiledCanvas> = new Map();
    private particleSystem: ParticleSystem;
    // E21.2 — client-local collectibles list. Set/reset on track load
    // via applyExtraRegions (where the centerline becomes available).
    // E21.5 will replace local seeding with server broadcast.
    private collectibleController: CollectibleController = new CollectibleController();

    private trailsOverdrawCounter: number;
    private background: Background;
    private session: Session;
    private scheduler: Scheduler;
    private loop: GameLoop | null = null;
    private ui: {
        setVisible(v: boolean): void;
        setHighscoreOpen(v: boolean): void;
        setLeaderboardOpen(v: boolean): void;
        updateScores(scores: Array<{ name: string; best: number; current: number; multiplier: number }>): void;
        updateHUD(hud: { boost: { charge: number; max: number; active: boolean }; lap: { best: number | null; last: number | null; current: number | null; ghostDelta?: number | null } }): void;
    };
    private lapCounter: LapCounter | null = null;
    // E23.2 — best-lap ghost. Pulls saved PB path + ms from
    // PlayerManager and samples per frame against the current lap
    // clock. `null` until ensureLocalPlayer has resolved the player id.
    private ghostController: GhostController | null = null;
    private decorations: TrackDecoration[] = [];
    private deepBackgroundConfig: { layer: number; sprite: string; depth: number } | undefined;
    // E19.1 — resolved light vector for shadow rendering. Re-read on
    // track load (bundle.light or localStorage global default).
    // E36.1 — day cycle (sun, atmosphere, shadow strength, world-clock
    // anchoring, override) extracted to DayCycleManager.
    private dayCycle = new DayCycleManager();
    // E20 — editable background layers for this track. Re-read on
    // track load; empty ⇒ renderer falls back to legacy preset bg.
    private currentBackgroundLayers: import('./editor/EditorState').BackgroundLayer[] = [];
    // Spawn point captured by loadTrack — applied to the local car on the
    // first simStep tick after creation (the local player doesn't exist yet
    // during the initial loadTrack call).
    private pendingSpawn: { x: number; y: number; angle: number; layer?: number } | null = null;
    // E28.6 — last pose we POSTed to /session. Used to skip the
    // periodic save when nothing has changed (idle car, paused tab).
    // E36.4 — sessionSnapshot + lastSavedPose owned by SessionPoseManager;
    // see `pose` field below. Old fields removed.
    private readonly layerTransitions = new LayerTransitionController();
    private showCheckpoints: boolean = false;
    // P119 — touch devices get half the world scale (≈ 2× the visible
    // area) so the player can plan turns ahead. iPhone-13 landscape at
    // worldScale 0.67 barely showed the car + immediate corner; 0.34
    // surfaces the next turn comfortably. Desktop unchanged.
    private worldScale: number = isTouchDevice() ? 0.34 : 0.67;
    private zoomBaseline: number = isTouchDevice() ? 0.34 : 0.67;
    private zoom: ZoomController;
    private worldRenderer: WorldRenderer | null = null;
    // E28 — server-backed session client + the snapshot fetched on
    // bootstrap. Snapshot may be null (fresh tab, server down). Later
    // stories use sessionSnapshot to seed best-laps, ghost, last pose.
    private sessionClient: SessionClient = new SessionClient();
    // E36.4 — pose lifecycle (snapshot, change-gated save).
    pose = new SessionPoseManager(this.sessionClient, {
        getLocalPlayer: () => this.playerManager?.getLocalPlayer() ?? null,
        getTrackId: () => this.session?.trackName,
        getCarType: () => this.session?.carType,
    });
    // E36.5 — track-load + per-frame compositing pipeline.
    private trackLifecycle = new TrackLifecycle(this);
    // E36.6 — per-frame physics step + render orchestration.
    private loopDriver = new GameLoopDriver(this);
    // E31.4 — multiplayer room controller. Created in setup() once the
    // sessionClient is wired so we can pass the local sessionId in.
    public roomController: RoomController | null = null;
    // P140 — follows the room's track; tells the player when it can't be loaded.
    private readonly roomTrackFollower = new RoomTrackFollower({
        ensureAvailable: (trackId) => ensureTrackAvailableLocally(trackId),
        currentTrack: () => this.session?.trackName ?? '',
        roomTrack: () => this.roomController?.room?.currentTrackId ?? null,
        load: (trackId) => this.loadTrack(trackId),
        notify: (text) => this.eventBus.emit('mp:roomNotice', { text }),
        wait: (ms) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
    });
    // E53.2 — client race state (inert until a race-event for the
    // current room arrives). GameLoopDriver reads effectivePhase each
    // frame for the countdown input freeze.
    public raceController: RaceController = new RaceController();
    // E55.1 — the player's OWN car pick, remembered while a fixed-car
    // room policy overrides it; restored on leave / policy relax.
    private ownCarChoice: string | null = null;
    // P089 — server-authoritative time-of-day. Anchor + cycle fetched
    // once at bootstrap; per-frame timeOfDay is derived from
    // `(Date.now() - worldStart) / cycleMs % 1`. Null = fallback to the
    // local advanceTime path so the game still runs without the server.
    private worldClock: { worldStartEpochMs: number; cycleMs: number } | null = null;
    // E29.3 — local lap counter for the broadcast event. Sessions are
    // short-lived (one race ≈ a few laps); we don't need persistence,
    // just a monotonic number per session.
    private localLapNumber: number = 0;
    private _lastStepMs: number = 16.6;
    
    // Mode management
    private modeManager: ModeManager | null = null;
    private editorManager: EditorManager | null = null;
    private playModeController: PlayModeController | null = null;
    private modeCoordinator: ModeCoordinator | null = null;

    private readonly eventBus: GameEventBus;
    private readonly state: GameState;

    constructor(services: GameRuntimeServices = {}) {
        this.eventBus = services.eventBus ?? new EventBus<GameEvents>();
        this.state = services.state ?? new GameState(this.eventBus, { defaultPlayerName: DEFAULT_PLAYER_NAME });

        // P071 — fill the whole viewport. Was multiplying by
        // DEFAULT_CANVAS_VISIBLE_FACTOR (0.996) which left a thin border
        // on all sides; combined with body 99vw/99vh below + Mantine's
        // light-theme body background this manifested as a visible
        // white frame around the game.
        this.canvasSize = {
            width: window.innerWidth,
            height: window.innerHeight,
        }
        this.miniMapDimensions = {
            ...DEFAULT_MINIMAP_SIZE,
        };

        this.mapSize = {
            ...DEFAULT_MAP_SIZE,
        }
        this.layer1 = new Image();
        this.layer2 = new Image();
        this.playerManager = new PlayerManager();
        this.zoomBaseline = this.worldScale;
        this.scheduler = new Scheduler();
        this.zoom = new ZoomController({
            baseline: this.worldScale,
            minRelative: ZOOM_MIN_RELATIVE,
            speedForMin: SPEED_FOR_MIN_ZOOM,
            smooth: ZOOM_SMOOTH
        });
    }

    async preload() {
        const imageSources = Array.from(new Set(Object.values(BACKGROUND_IMAGE_SOURCES)));
        await Promise.all(imageSources.map((src) => loadImage(src)));
    }


    async setup() {

        // Load car and track data before any other usage
        await Promise.all([
            CarData.loadFromJSON('assets/cars.json'),
            TrackData.loadFromJSON('assets/tracks.json')
        ]);

        // If launched with ?track=<id>, fetch the shared bundle into localStorage
        // before the session boots so the loaded trackName actually resolves.
        const sharedTrackName = await bootstrapSharedTrackFromUrl();

        // E28.3 — server session bootstrap. Awaited before loadTrack so
        // the very first frame paints with the restored trackId. URL
        // params (?track=<id>) still win over the saved trackId — explicit
        // user intent beats stored state. Failure (404/network/server
        // down) yields a null snapshot and the rest of setup behaves
        // exactly like today.
        const [snapshot, worldClock] = await Promise.all([
            this.sessionClient.fetchSnapshot(),
            this.sessionClient.fetchWorldClock(),
        ]);
        this.pose.setSnapshot(snapshot);
        if (worldClock) {
            this.dayCycle.setWorldClock({
                worldStartEpochMs: worldClock.worldStartEpochMs,
                cycleMs: worldClock.cycleMs,
            });
        }

        this.session = this.state.ensureSession();
        if (sharedTrackName) {
            this.state.updateTrack(sharedTrackName);
        } else if (snapshot?.trackId) {
            this.state.updateTrack(snapshot.trackId);
        }
        if (snapshot?.carType) {
            this.state.updateCarType(snapshot.carType);
        }
        // P147 — the first-visit track lives on the server; download it
        // now, and start on the built-in fallback if that is not possible.
        if (this.session.trackName === FIRST_VISIT_TRACK
            && !(await ensureTrackAvailableLocally(FIRST_VISIT_TRACK))) {
            this.state.updateTrack(FIRST_VISIT_FALLBACK_TRACK);
        }
        // E28.4 — seed PlayerManager's best-lap cache from the snapshot
        // BEFORE the first loadTrack so the lap counter, ghost, and
        // best-lap HUD start with the saved values instead of fresh-zero.
        this.playerManager.attachSessionClient(this.sessionClient, snapshot);

        // E53.2 — race controller wired to the event bus. Countdown
        // respawns the local car at the start line; the per-frame input
        // freeze lives in GameLoopDriver (effectivePhase).
        this.raceController = new RaceController({
            onSnapshot: (race) => this.eventBus.emit('race:updated', { race }),
            onPhaseChange: (phase) => {
                if (phase === 'countdown') {
                    // E55.1 — re-assert the car policy so nobody races
                    // the wrong car, then line everyone up.
                    this.applyCarPolicy(this.roomController?.room ?? null);
                    this.respawnAtStartLine();
                }
            },
        });

        // E31.4 — multiplayer room controller. Default is the temp
        // session (roomId = sessionId). Host/join via SessionPanel UI.
        this.roomController = new RoomController(
            this.sessionClient,
            this.sessionClient.getSessionId(),
            {
                onTrackChanged: (trackId) => {
                    // P094 — shared tracks the joiner doesn't have yet are
                    // downloaded first. P140 — a failed download is told to
                    // the player and retried instead of failing silently.
                    void this.roomTrackFollower.follow(trackId);
                },
                onLeftRoom: () => {
                    this.roomTrackFollower.cancel();
                    this.raceController.clear(); // E53.2
                    this.applyCarPolicy(null); // E55.1 — restore own pick
                    this.eventBus.emit('mp:roomLeft' as any, {} as any);
                },
                onUpdated: (summary) => {
                    if (summary === null) this.raceController.clear(); // E53.2 — manual leave
                    this.applyCarPolicy(summary); // E55.1
                    this.eventBus.emit('mp:roomChanged' as any, { summary } as any);
                },
            },
        );

        // E54.3 — `?room=<id>` invite links: auto-join after the instant-
        // drive spawn. Mirrors the proven `?track=` param. Errors keep
        // free drive untouched and surface as a toast.
        void this.joinRoomFromUrl();

        // E56.4 — pick up the OAuth redirect token (strips the URL) and,
        // when signed in, claim the leaderboard identity: the account
        // display name becomes the player name (8-char cap as usual).
        const authBoot = bootstrapAuthFromUrl();
        if (authBoot.error) {
            this.eventBus.emit('mp:roomNotice', { text: `sign-in failed: ${authBoot.error}` });
        }
        void fetchMe().then((account) => {
            if (!account) return;
            this.setPlayerName(account.displayName.slice(0, 8));
        });

        this.scheduler.add('save', SCHEDULER_INTERVALS.saveSessionMs, () => {
            this.state.persist();
        });

        // E28.6 — periodic pose save. Skipped when the car hasn't moved
        // (lastSavedPose comparison), otherwise POSTs the current
        // {trackId, carType, lastPose} so a reload restores the same view.
        this.scheduler.add('sessionPose', SCHEDULER_INTERVALS.sessionPoseSaveMs, () => {
            this.pose.maybeSavePose();
        });
        // Unload-time beacon — sendBeacon is the only API that reliably
        // fires during visibilitychange='hidden' / pagehide. Without it
        // a tab-close right after movement would skip the last 2 s of
        // pose updates.
        if (typeof window !== 'undefined' && typeof document !== 'undefined') {
            const beaconSave = () => {
                const pose = this.pose.currentPoseSnapshot();
                if (!pose) return;
                this.sessionClient.saveBeacon({
                    trackId: pose.trackId,
                    carType: pose.carType,
                    lastPose: pose.lastPose,
                });
            };
            document.addEventListener('visibilitychange', () => {
                if (document.visibilityState === 'hidden') beaconSave();
            });
            window.addEventListener('pagehide', beaconSave);
        }

        // Create track with placeholder bounds - loadTrack will set the correct scaled bounds
        this.track = new Track(this.session.trackName, this.trackCtx, this.mapSize, [])
        this.camera = new Camera({canvasSize: this.canvasSize});
        this.camera.setScale(this.worldScale);

        this.inputController = new InputController(InputType.KEYBOARD);

        let backgroundData = new BackgroundData();
        backgroundData.getLayers('jungle').then((layers) => {
            this.background = new Background({
                mapSize: this.mapSize,
                layers: layers
            });
        });

        this.canvas = document.createElement('canvas');
        this.canvas.width = this.canvasSize.width;
        this.canvas.height = this.canvasSize.height;
        // P071 — body fills the full viewport (was 99vw/99vh which
        // exposed a strip of body background around the canvas).
        document.querySelector('body').style.width = '100vw';
        document.querySelector('body').style.height = '100vh';
        document.querySelector('body').style.overflow = 'hidden';

        document.getElementById('sketch-holder').appendChild(this.canvas);
        this.ctx = this.canvas.getContext('2d');

        // P117 — read the canvas's RENDERED size (clientWidth/clientHeight
        // after CSS layout) instead of `window.innerWidth`. On iOS Safari
        // landscape with `viewport-fit=cover` the layout viewport (100vw)
        // includes the safe-area gutter while `window.innerWidth` excludes
        // it — so a backing store sized to innerWidth gets stretched
        // horizontally to fill the wider CSS box. Reading clientWidth
        // keeps the buffer in lock-step with the visible canvas.
        const syncCanvasToCss = (): void => {
            // clientWidth/Height read POST CSS layout, so they reflect the
            // actual rendered size in CSS pixels. Fall back to innerWidth
            // for the rare case clientWidth is 0 (canvas hidden / detached).
            const w = this.canvas.clientWidth || window.innerWidth;
            const h = this.canvas.clientHeight || window.innerHeight;
            if (this.canvasSize.width === w && this.canvasSize.height === h) return;
            this.canvasSize.width = w;
            this.canvasSize.height = h;
            this.canvas.width = w;
            this.canvas.height = h;
            if (this.miniMap) {
                // E42.4 — top-right on touch; bottom-left elsewhere.
                if (isTouchDevice()) {
                    this.miniMap.position.x = Math.max(10, w - this.miniMap.maxWidth - 16);
                    this.miniMap.position.y = 16;
                } else {
                    this.miniMap.position.x = 10;
                    this.miniMap.position.y = h - 200;
                }
            }
        };
        // First sync after the canvas is in the DOM so clientWidth is valid.
        // Use rAF so the browser has applied CSS layout to the canvas.
        requestAnimationFrame(syncCanvasToCss);
        window.addEventListener('resize', syncCanvasToCss);
        window.addEventListener('orientationchange', () => {
            // iOS sometimes fires orientationchange BEFORE the new layout
            // is applied — defer by one frame so clientWidth reflects the
            // post-rotation viewport.
            requestAnimationFrame(syncCanvasToCss);
        });
        // P117 — iOS Safari's URL bar slide doesn't fire `window.resize`,
        // but it does fire `visualViewport.resize`. Hooking that one too
        // keeps the canvas in sync when the address bar appears / hides
        // mid-game (otherwise the buffer stretches until the next
        // device rotation).
        if (typeof window.visualViewport !== 'undefined' && window.visualViewport) {
            window.visualViewport.addEventListener('resize', syncCanvasToCss);
        }

        // P072 — F toggles browser fullscreen (real fullscreen, hides
        // browser chrome + OS taskbar). Accepts both layout-mapped 'f'
        // and physical KeyF so non-QWERTY layouts still hit it. Skips
        // when typing in an input field so player-name entry isn't
        // hijacked. Bare-modifier presses only (Ctrl-F is browser find).
        window.addEventListener('keydown', (e) => {
            if (e.metaKey || e.ctrlKey || e.altKey) return;
            const target = e.target as HTMLElement | null;
            const tag = target?.tagName;
            if (tag === 'INPUT' || tag === 'TEXTAREA' || target?.isContentEditable) return;
            if (e.key !== 'f' && e.key !== 'F' && e.code !== 'KeyF') return;
            e.preventDefault();
            if (document.fullscreenElement) {
                document.exitFullscreen?.();
            } else {
                document.documentElement.requestFullscreen?.();
            }
        });

        this.trailsByLayer.clear();
        this.trailsOverdrawCounter = 0;

        // P061 — pool cap 2000 → 1200. P053+P060's data showed
        // sparkDrawn p95=1494, max=1729 → spark draw cost was 4.09ms
        // avg / 15.9ms max, accounting for ~17ms decorParticles spikes
        // (~10% of frames at 40-50fps instead of the 100-250fps
        // baseline). At 1200 the existing per-burst shrink-on-cap
        // (ParticleSystem.spawnFromBurst) kicks in earlier, capping
        // alive particles ~40% lower. Smoke draws at most ~750/frame
        // so it stays under cap; sparks bear the reduction. Per-player
        // cap 150 → 100 to keep one-player bursts proportional.
        this.particleSystem = new ParticleSystem(1200, 100);

        this.miniMapCanvas = document.createElement('canvas');
        this.miniMapCtx = this.miniMapCanvas.getContext('2d');
        const mmMaxWidth = 120;
        // E42.4 — same anchor logic as the resize listener above.
        const mmPos = isTouchDevice()
            ? { x: Math.max(10, this.canvasSize.width - mmMaxWidth - 16), y: 16 }
            : { x: 10, y: this.canvasSize.height - 200 };
        this.miniMap = new MiniMap({
            offscreenCtx: this.miniMapCtx,
            track: this.track,
            maxWidth: mmMaxWidth,
            position: mmPos,
        });
        this.miniMapCanvas.width = this.mapSize.width * this.miniMap.scale;
        this.miniMapCanvas.height = this.mapSize.height * this.miniMap.scale;

        // S43.3 — the merged "trackRef" canvas is retired to a 1×1
        // stub. Its only reader is CompositeRenderer's pre-first-load
        // fallback (layerCanvases empty), which only ever saw blank
        // content: getRoadLayers() always yields ≥ layer 0, so layer
        // canvases exist from the first track load onward. A full-map
        // backing store here cost 80–210 MB for nothing (see
        // findings/canvas-memory.md).
        this.trackCanvas = document.createElement('canvas');
        this.trackCanvas.width = 1;
        this.trackCanvas.height = 1;
        this.trackCtx = this.trackCanvas.getContext('2d');
        this.trackCtx.globalAlpha = 1;
        // E62.4 — no road surface is built here: the track is still the empty
        // placeholder, and a full-map canvas for it cost 76 MiB that no frame showed.

        this.effects = new VisualEffectsController();
        this.effects.setParticleSystem(this.particleSystem);
        // E22.1 — trail stamps emitted inside a ramp polygon get
        // re-routed to that ramp's lo layer so the WebGL warp pass
        // (E22.3) only needs to sample a single trail canvas. Outside
        // any ramp, returns null and the stamp uses car.layer (legacy).
        this.effects.setTrailLayerResolver((x, y) => this.layerTransitions.loLayerForPoint(x, y));

        this.net = new NetworkController({
            onRemoteUpdate: (id, snapshot, stamps, meta) => {
                this.playerManager.onNetworkSnapshot(id, snapshot, stamps, meta);
                this.eventBus.emit('network:snapshot', { id, snapshot, stamps });
            },
            onRemove: (id) => this.playerManager.removePlayer(id),
            // E61.3 — fired by the socket itself, so a first connect that only
            // succeeds on a retry is announced too.
            onConnected: () => this.eventBus.emit('network:connected', { socketId: this.net.socketId }),
            onDisconnect: () => this.eventBus.emit('network:disconnected'),
            onError: (error) => this.eventBus.emit('runtime:error', { message: 'Network error', error }),
            // E52.2 — reconnect lifecycle → event bus → ConnectionStatus UI.
            onReconnecting: (attempt, delayMs) => this.eventBus.emit('network:reconnecting', { attempt, delayMs }),
            onReconnected: () => {
                this.eventBus.emit('network:reconnected');
                // E60.4 — the server may have given our room seat away while we were gone.
                void this.roomController?.reclaimSeat();
            },
            // E53.2 — race lifecycle pushes → RaceController.
            onRaceEvent: (evt) => {
                this.raceController.applyPushedRace(evt, this.roomController?.currentRoomId ?? '');
            },
            // E52.3 — server-pushed room events. RoomController updates
            // its state (track-follow, host-left revert); membership
            // changes surface as toasts.
            onRoomEvent: (evt) => {
                this.roomController?.applyPushedEvent(evt);
                if (evt.type === 'member-joined' && evt.memberName) {
                    this.eventBus.emit('mp:roomNotice', { text: `${evt.memberName} joined` });
                } else if (evt.type === 'member-left' && evt.memberName) {
                    this.eventBus.emit('mp:roomNotice', { text: `${evt.memberName} left` });
                } else if (evt.type === 'host-changed') {
                    this.eventBus.emit('mp:roomNotice', { text: `${evt.memberName || 'someone'} is now the host` });
                }
            },
            // E21.5 — every PlayerState broadcast carries the server's
            // authoritative collectibles list; reconcile locally.
            // Gated behind COLLECTIBLES_ENABLED so a disabled-client
            // ignores the snapshot entirely (server-side state still
            // ticks but doesn't manifest visually).
            onCollectiblesSnapshot: (items) => {
                if (!COLLECTIBLES_ENABLED) return;
                this.collectibleController.applyServerSnapshot(items);
            },
            // E21.5 — pickup-burst events from the server fire the burst
            // on EVERY client at the orb's last XY. The picking client
            // also rendered its own burst immediately for zero-latency
            // feedback; duplicate visual on the picker is harmless.
            // P068 — vx/vy carry the picker's velocity for momentum.
            onCollectibleBursts: (bursts) => {
                if (!COLLECTIBLES_ENABLED) return;
                for (const b of bursts) {
                    this.particleSystem.spawnPickupBurst(b.x, b.y, b.vx, b.vy);
                }
            },
            // E29.3 — remote lap-finish events. Filter by local trackId
            // (server attaches every finish to every broadcast). Emit on
            // the event bus so the UI can render a transient toast
            // independently of the renderer.
            onRemoteLapFinishes: (events) => {
                for (const ev of events) {
                    if (ev.trackId && ev.trackId !== this.session?.trackName) continue;
                    const localId = this.playerManager.getLocalPlayer()?.id;
                    if (ev.playerId && ev.playerId === localId) continue;
                    this.eventBus.emit('mp:remoteLapFinish', ev);
                    // E29.6 — probe-visible counter so the integration
                    // probe can assert a finish event landed without
                    // polling the DOM toast.
                    (this as any).__mpLapFinishCount = ((this as any).__mpLapFinishCount ?? 0) + 1;
                }
            },
        }, this.effects);

        this.scheduler.add('netSend', SCHEDULER_INTERVALS.networkSendMs, () => {
            const localPlayer = this.playerManager.getLocalPlayer();
            if (localPlayer) {
                // E29.1 / E29.2 / E31.2 — refresh per-tick context so
                // the outbound PlayerState carries trackId + carType +
                // roomId. roomId defaults to the local sessionId so two
                // unjoined clients never see each other.
                this.net.setContext(
                    this.session?.trackName ?? '',
                    this.session?.carType ?? '',
                    this.roomController?.currentRoomId ?? '',
                );
                this.net.sendInput(localPlayer);
            }
        });

        // Create Preact UI after data is loaded
        const carTypes = CarData.types.map(t => t.name);
        const tracks = TrackData.tracks.map(t => ({ 
            value: t.name, 
            label: TrackData.getDisplayName(t.name) 
        }));
        
        this.ui = mountUI({
            session: this.session,
            carTypes,
            tracks,
            actions: {
                setPlayerName: (n) => this.setPlayerName(n),
                setCarType: (t) => this.setCarType(t),
                loadTrack: (tr) => this.loadTrack(tr),
                toggleEditor: () => this.eventBus.emit('ui:toggleEditor'),
                // E63.6 — the coordinator records which track was driven
                // before the editor opened, so the session is not changed here.
                openEditor: (target) => {
                    this.modeCoordinator?.openEditor(
                        typeof target === 'string' ? { kind: 'stored', trackId: target }
                            : target && 'publish' in target ? { kind: 'stored', trackId: target.publish, publish: true }
                                : target && 'draft' in target ? { kind: 'draft', bundle: target.draft }
                                    : undefined,
                    );
                },
            },
            scores: [],
            hud: {
                boost: { charge: 0, max: 1, active: false },
                lap: { best: null, last: null, current: null }
            },
            events: this.eventBus,
            roomController: this.roomController,
            sessionClient: this.sessionClient,
            publishCurrentTrackIfLocal: () => this.publishCurrentTrackIfLocal(),
            localTrackToPublish: () => this.trackLifecycle.localTrackToPublish(),
            inputController: this.inputController,
            // E53.3 — clock-derived race view for the RaceHUD.
            getRaceView: () => {
                const serverNow = this.net.getServerTime();
                return {
                    snapshot: this.raceController.race,
                    effectivePhase: this.raceController.effectivePhase(serverNow),
                    msUntilPhaseEnd: this.raceController.msUntilPhaseEnd(serverNow),
                };
            },
            localPlayerId: this.sessionClient.getSessionId(),
        });

        // E36.4 — hotkey bindings live in HotkeyManager. Game just
        // supplies callbacks; ghostController is looked up lazily
        // because it's created later in initializeModeManagement().
        new HotkeyManager({
            input: this.inputController,
            ui: this.ui,
            events: this.eventBus,
            onToggleCheckpoints: () => { this.showCheckpoints = !this.showCheckpoints; },
            onTogglePlayMode: () => { this.modeCoordinator?.toggle(); },
            isBuildMode: () => this.modeCoordinator?.getModeManager()?.isBuildMode() ?? false,
            onCreateTrackFromBestLap: () => this.createTrackFromBestLap(),
            getGhostController: () => this.ghostController,
        }).bind();

        this.eventBus.on('session:carChanged', ({ carType }) => {
            this.playerManager.setCarType(carType);
        });
        this.eventBus.on('session:updated', ({ session }) => {
            this.playerManager.setPlayerName(session.playerName);
        });

        // E61.3 — a failed first connect is not fatal: the game runs offline
        // and the transport keeps retrying (`network:connected` comes from
        // the socket's own open).
        this.net.start()
            .catch((error) => {
                this.eventBus.emit('runtime:error', { message: 'Failed to connect network', error });
            });

        // Initialize mode management first
        this.initializeModeManagement();

        // Then load the track
        this.loadTrack(this.session.trackName);

        // S63.9 — back from the sign-in that Publish started: reopen that
        // track in the editor with the publish dialog. Nothing is published
        // until the creator presses Publish there.
        const publishTrackId = trackToPublishOnBoot({
            getItem: (k) => window.localStorage.getItem(k),
            setItem: (k, v) => window.localStorage.setItem(k, v),
            removeItem: (k) => window.localStorage.removeItem(k),
        }, authBoot, Date.now());
        if (publishTrackId) {
            this.modeCoordinator?.openEditor({ kind: 'stored', trackId: publishTrackId, publish: true });
        }

        // P099 — `?time=HHMM` URL pin. Done after loadTrack so the
        // first frame already reflects the requested time-of-day
        // (lighting recompute happens on the next tick).
        if (typeof window !== 'undefined') {
            try {
                const params = new URLSearchParams(window.location.search);
                const pinned = parseTimeQueryParam(params.get('time'));
                if (pinned !== null) this.setTimeOfDayOverride(pinned);
            } catch (_) { /* ignore — URL parsing failures shouldn't block boot */ }
        }

        // Initialize world renderer
        this.worldRenderer = new WorldRenderer({
            camera: this.camera,
            background: this.background,
            trackCtx: this.trackCtx,
            trailsForLayer: (layer) => this.getTrailsForLayer(layer),
            trailsForLayerOrNull: (layer) => this.getTrailsForLayerOrNull(layer),
            trailsLayers: () => this.trailsByLayer.keys(),
            particleSystem: this.particleSystem,
            miniMap: this.miniMap,
            ui: this.ui,
            canvasSizeRef: this.canvasSize
        });
        this.worldRenderer.setLayerCanvases(this.trackLayerCanvases);

        // Start the game loop
        this.loop = new GameLoop({
            fixedStepMs: STEP_MS,
            maxSteps: MAX_STEPS,
            onStep: (stepMs) => this.simStep(stepMs),
            onFrame: (now) => this.renderFrame(now)
        });
        this.loop.start();

    }



    private simStep(stepMs: number): void {
        this.loopDriver.step(stepMs);
    }

    private renderFrame(now: number = performance.now()): void {
        this.loopDriver.render(now);
    }


    private initializeModeManagement(): void {
        // Initialize play mode controller
        this.playModeController = new PlayModeController(this.track, this.miniMap);

        this.modeCoordinator = new ModeCoordinator({
            canvas: this.canvas,
            eventBus: this.eventBus,
            state: this.state,
            editorConfig: {
                rootElId: 'sketch-holder',
                canvasSizeRef: this.canvasSize,
                configScale: {
                    EDITOR_GRID_SIZE,
                    EDITOR_TO_WORLD_SCALE
                },
                deps: {
                    EditorState,
                    EditorViewport,
                    EditorPath,
                    BoundsGenerator,
                    EditorUI,
                    Serializer,
                    Integrations
                },
                callbacks: {
                    // E21 — Inspector "Time of day" slider → Game.
                    setTimeOfDay: (t) => this.setTimeOfDayOverride(t),
                    getTimeOfDay: () => ({
                        t: this.getActiveTimeOfDay(),
                        auto: this.isDayCycleAuto(),
                    }),
                    // E24.4 — editor toolbar "Rebake lighting" button.
                    // force=true bypasses the 200ms auto-bake perf gate.
                    onRebakeLighting: () => {
                        const ms = this.track.bakeLighting(true);
                        console.log(`[lighting] manual rebake: ${ms.toFixed(1)}ms`);
                    },
                },
            },
            callbacks: {
                onTestDrive: (payload) => this.trackLifecycle.startTestDrive(payload),
                onLeaveEditor: (payload) => this.trackLifecycle.leaveEditor(payload),
                onModeChanged: () => {
                    this.modeManager = this.modeCoordinator?.getModeManager() ?? null;
                }
            }
        });

        this.modeCoordinator.initialize();
        this.editorManager = this.modeCoordinator.getEditorManager();
        this.modeManager = this.modeCoordinator.getModeManager();

        // E21 — runtime day-cycle HUD. Mounted only when ?debug=1 is in
        // the URL (or window.__SWAYTRACE_DEBUG__ is set). Lives in play
        // mode so you can actually see the sky change as you drag.
        mountDayCycleHUDIfDebug({
            getTimeOfDay: () => ({
                t: this.getActiveTimeOfDay(),
                auto: this.isDayCycleAuto(),
            }),
            setTimeOfDay: (t) => this.setTimeOfDayOverride(t),
            getLightReadout: () => ({
                angle: this.dayCycle.getCurrentLight().angle,
                elevation: this.dayCycle.getCurrentLight().elevation,
                shadowStrength: this.dayCycle.getCurrentShadowStrength(),
            }),
            getShadowStats: () => this.worldRenderer?.getLastShadowStats() ?? [],
            rebakeLighting: () => this.track?.bakeLighting?.(true) ?? -1,
        });

        // Always expose a one-shot light readout on window so the user can
        // dump the current sun/atmos state from DevTools regardless of HUD
        // mount. Useful when diagnosing shadow bugs.
        (window as unknown as { __SWAYTRACE_LIGHT__?: () => unknown }).__SWAYTRACE_LIGHT__ = () => ({
            t: this.getActiveTimeOfDay(),
            auto: this.isDayCycleAuto(),
            light: { ...this.dayCycle.getCurrentLight() },
            shadowStrength: this.dayCycle.getCurrentShadowStrength(),
        });
    }

    setWorldScale(scale: number): void {
        this.worldScale = scale;
        this.zoomBaseline = scale;
        this.zoom.setBaseline(scale);
        this.camera.setScale(scale);
    }

    private applyMapSize(size: Dimensions): void {
        this.trackLifecycle.applyMapSize(size);
    }

    setCarType(carTypeName: string) {
        this.state.updateCarType(carTypeName);
        // PlayerManager updates via the session:carChanged subscription in setup().
    }

    /**
     * E55.1 — enforce the room car policy on the local player. Fixed
     * policy: remember the player's own pick once, switch to the locked
     * car. Relaxed/left: restore the pick. Idempotent per summary.
     */
    private applyCarPolicy(summary: RoomSummary | null): void {
        const policy = summary?.settings?.carPolicy ?? 'any';
        const current = this.session?.carType ?? '';
        const target = carForPolicy(policy, this.ownCarChoice ?? current);
        if (policy !== 'any' && policy.startsWith('fixed:')) {
            if (current !== target) {
                if (this.ownCarChoice === null) this.ownCarChoice = current;
                this.setCarType(target);
            }
        } else if (this.ownCarChoice !== null) {
            const restore = this.ownCarChoice;
            this.ownCarChoice = null;
            if (current !== restore) this.setCarType(restore);
        }
    }

    loadTrack(name: string, options: { skipStateUpdate?: boolean } = {}) {
        this.trackLifecycle.loadTrack(name, options);
    }

    // E36.1 — day-cycle public API delegates to the manager.
    public setTimeOfDayOverride(t: number | null): void { this.dayCycle.setOverride(t); }
    public getActiveTimeOfDay(): number { return this.dayCycle.getActive(); }
    public isDayCycleAuto(): boolean { return this.dayCycle.isAuto(); }

    /**
     * E13.2 — Lazy factory for per-layer trails canvases. Same dims as
     * the original single trails canvas; one TiledCanvas per layer ever
     * touched by a trail emission.
     */
    public getTrailsForLayer(layer: number): TiledCanvas {
        let c = this.trailsByLayer.get(layer);
        if (!c) {
            c = new TiledCanvas(this.mapSize.width, this.mapSize.height, 1024);
            this.trailsByLayer.set(layer, c);
        }
        return c;
    }

    /**
     * Same as getTrailsForLayer but DOES NOT create a TiledCanvas if one
     * doesn't exist for `layer`. Used by the composite pass so iterating
     * many render layers (e.g. a track with mountains spanning -5..+10)
     * doesn't lazy-allocate ~280 MB of empty trails tiles per layer.
     */
    public getTrailsForLayerOrNull(layer: number): TiledCanvas | null {
        return this.trailsByLayer.get(layer) ?? null;
    }

    private setPlayerName(name: string) {
        this.state.updatePlayerName(name);
        // PlayerManager updates via the session:updated subscription in setup().
    }

    async publishCurrentTrackIfLocal(): Promise<string> {
        // Called from the host flow, after the player answered the share question.
        return this.trackLifecycle.publishCurrentTrackIfLocal({ confirmed: true });
    }

    // E36.2 — bootstrapSharedTrackFromUrl + ensureTrackAvailableLocally
    // moved to runtime/SharedTrackLoader.

    // P089 server-authoritative time-of-day was inlined here; now lives
    // in DayCycleManager.serverT (private). Game just calls
    // dayCycle.setWorldClock + dayCycle.tick / .derive.

    // E36.4 — poseForLoadedTrack / applySpawnTo / currentPoseSnapshot /
    // maybeSavePose moved to runtime/SessionPoseManager.

    private checkIdlePlayers() {
        return
    }

    /**
     * E54.3 — invite-link auto-join. Bad/full/gone rooms leave free
     * drive untouched and explain themselves in a toast.
     */
    private async joinRoomFromUrl(): Promise<void> {
        if (typeof window === 'undefined') return;
        let roomId = '';
        try {
            roomId = new URLSearchParams(window.location.search).get('room') ?? '';
        } catch { return; }
        if (!roomId || !this.roomController) return;
        const result = await this.roomController.join(roomId);
        if (!result) {
            this.eventBus.emit('mp:roomNotice', { text: `couldn't join room ${roomId} — it may be full or gone` });
        }
    }

    /**
     * E53.2 — race countdown: teleport the local car onto the start
     * checkpoint (same math as TrackLifecycle's initial spawn) with
     * zeroed velocity, and reset the lap counter so the first crossing
     * arms a fresh lap.
     */
    private respawnAtStartLine(): void {
        const spawn = startLineSpawn(this.track?.checkpoints);
        const lp = this.playerManager.getLocalPlayer();
        if (!spawn || !lp) return;
        applySpawnTo(lp, { ...spawn, layer: this.trackLifecycle.getStartLayer() });
        this.playerManager.resetLapCounter();
    }

    /**
     * E23.3 — compute the current ghost pose for the local player.
     * Returns null whenever the ghost shouldn't be drawn (controller
     * disabled, no PB, pre-lap, post-finish). LapCounter owns the
     * lap-clock origin (currentLapStartMs) — re-derived each frame so
     * the ghost auto-restarts on start-line crossings.
     */
    private sampleGhostFrame(): import('./race/GhostReplay').GhostFrame | null {
        if (!this.ghostController) return null;
        const lap = this.playerManager.getLapCounter();
        const lapStart = lap?.getState().currentLapStartMs;
        if (lapStart == null) return null;
        const lapClock = Date.now() - lapStart;
        return this.ghostController.sample(lapClock);
    }

    private createTrackFromBestLap(): void {
        if (!this.net.socketId || !this.session.trackName) {
            console.warn('Cannot create track: missing player ID or track name');
            return;
        }
        const bestPath = this.playerManager.getBestPathFor(this.session.trackName, this.net.socketId);
        if (!bestPath || bestPath.length < 3) {
            console.warn('No best lap path found or path too short');
            return;
        }
        try {
            const result = createTrackBundleFromBestLap({
                bestPath,
                sourceTrackId: this.session.trackName,
                sourceTrackDisplayName: TrackData.getDisplayName(this.session.trackName),
                playerName: this.session.playerName,
            });
            if (!result) {
                console.warn('Best lap track generation produced no bundle');
                return;
            }
            this.state.updateTrack(result.bundleId);
            this.loadTrack(result.bundleId);
        } catch (error) {
            console.error('Failed to create track from best lap:', error);
        }
    }


    private setTrackScore(score: Score) {
        this.playerManager.setTrackScore(score);
    }
}

export default Game;
