import { DayCycleManager } from "./runtime/DayCycleManager";
import { HotkeyManager } from "./runtime/HotkeyManager";
import { mountDayCycleHUDIfDebug } from "./runtime/ui/DayCycleHUD";
import Car from "./components/Car/Car";
import {Dimensions, gaussianRandom, loadImage, lerp, clamp} from "./utils/Utils";
import {InputController, InputType} from "./InputController";
import Track from "./components/Playfield/Track";
import MiniMap from "./components/Playfield/MiniMap";
import Camera from "./components/Camera/Camera";
import Player, { TrailStamp } from "./components/Player/Player";
import { NetworkController, REMOTE_INTERPOLATION_DELAY_MS } from "./net/NetworkController";
import { SessionClient } from "./net/SessionClient";
import { SessionPoseManager, applySpawnTo } from "./runtime/SessionPoseManager";
import { TrackLifecycle } from "./runtime/TrackLifecycle";
import { RoomController } from "./net/RoomController";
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
import { applyBoostImpulse } from "./collectibles/boost";
import { COLLECTIBLES_ENABLED } from "./collectibles/config";
import { LapCounter } from "./race/LapCounter";
import { GhostController } from "./race/GhostController";
import { GHOST_DEFAULT_ON } from "./race/ghostConfig";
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
import { liveDebug } from "./debug/LiveDebugStream";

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
    private trackLayerCanvases: Map<number, HTMLCanvasElement> | null = null;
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
    private worldScale: number = .67;
    private zoomBaseline: number = .67;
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
    // E31.4 — multiplayer room controller. Created in setup() once the
    // sessionClient is wired so we can pass the local sessionId in.
    public roomController: RoomController | null = null;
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
        // E28.4 — seed PlayerManager's best-lap cache from the snapshot
        // BEFORE the first loadTrack so the lap counter, ghost, and
        // best-lap HUD start with the saved values instead of fresh-zero.
        this.playerManager.attachSessionClient(this.sessionClient, snapshot);

        // E31.4 — multiplayer room controller. Default is the temp
        // session (roomId = sessionId). Host/join via SessionPanel UI.
        this.roomController = new RoomController(
            this.sessionClient,
            this.sessionClient.getSessionId(),
            {
                onTrackChanged: async (trackId) => {
                    if (!trackId || trackId === this.session?.trackName) return;
                    // P094 — auto-download shared tracks the joiner
                    // doesn't have yet; otherwise loadTrack falls back
                    // to a default and the trackId filter drops the
                    // host's snapshots.
                    const ready = await ensureTrackAvailableLocally(trackId);
                    if (!ready) {
                        console.warn('[room] track', trackId, 'unreachable — staying on', this.session?.trackName);
                        return;
                    }
                    this.loadTrack(trackId);
                },
                onLeftRoom: () => {
                    this.eventBus.emit('mp:roomLeft' as any, {} as any);
                },
                onUpdated: (summary) => {
                    this.eventBus.emit('mp:roomChanged' as any, { summary } as any);
                },
            },
        );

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

        // P071 — re-fit the canvas on window resize so the game stays
        // fullscreen when the user resizes / un-maximises the browser.
        // canvasSize is the shared ref the renderer + camera read from,
        // so mutating it in place propagates without further wiring.
        // P073 — also re-anchor the minimap to the new bottom-left.
        // Its position.y was set once at init; without this, entering
        // fullscreen leaves it floating mid-screen.
        window.addEventListener('resize', () => {
            this.canvasSize.width = window.innerWidth;
            this.canvasSize.height = window.innerHeight;
            this.canvas.width = this.canvasSize.width;
            this.canvas.height = this.canvasSize.height;
            if (this.miniMap) {
                this.miniMap.position.y = this.canvasSize.height - 200;
            }
        });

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
        this.miniMap = new MiniMap({
            offscreenCtx: this.miniMapCtx, 
            track: this.track, 
            maxWidth: 120,
            position: { x: 10, y: this.canvasSize.height - 200 }
        });
        this.miniMapCanvas.width = this.mapSize.width * this.miniMap.scale;
        this.miniMapCanvas.height = this.mapSize.height * this.miniMap.scale;

        this.trackCanvas = document.createElement('canvas');
        this.trackCanvas.width = this.mapSize.width;
        this.trackCanvas.height = this.mapSize.height;
        this.trackCtx = this.trackCanvas.getContext('2d');
        this.trackCtx.globalAlpha = 1;
        this.rerenderTrack();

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
            onDisconnect: () => this.eventBus.emit('network:disconnected'),
            onError: (error) => this.eventBus.emit('runtime:error', { message: 'Network error', error }),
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
                openEditor: (trackId?: string) => {
                    if (trackId) {
                        this.state.updateTrack(trackId);
                    }
                    this.eventBus.emit('ui:toggleEditor');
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
            onCreateTrackFromBestLap: () => this.createTrackFromBestLap(),
            getGhostController: () => this.ghostController,
        }).bind();

        this.eventBus.on('session:carChanged', ({ carType }) => {
            this.playerManager.setCarType(carType);
        });
        this.eventBus.on('session:updated', ({ session }) => {
            this.playerManager.setPlayerName(session.playerName);
        });

        this.net.start()
            .then(() => {
                this.eventBus.emit('network:connected', { socketId: this.net.socketId });
            })
            .catch((error) => {
                this.eventBus.emit('runtime:error', { message: 'Failed to connect network', error });
            });

        // Initialize mode management first
        this.initializeModeManagement();

        // Then load the track
        this.loadTrack(this.session.trackName);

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
        this._lastStepMs = stepMs;

        // E21 — advance the day cycle (unless the debug slider has
        // pinned time-of-day). Derived values (light / atmosphere /
        // shadow strength) are recomputed in renderFrame so an override
        // applies even when the sim loop is paused (probes, editor
        // pause, etc.).
        // E36.1 — day cycle tick lives in the manager now. It's a no-op
        // when an override is set (P099 ?time=, editor slider).
        this.dayCycle.tick(stepMs);

        if (!this.net.socketId) {
            return;
        }

        const socketId = this.net.socketId;
        const localPlayer = this.playerManager.ensureLocalPlayer(
            this.session,
            socketId,
            CarData.types[0]?.name || "default",
            this.session.trackName
        );

        if (localPlayer && this.pendingSpawn) {
            applySpawnTo(localPlayer, this.pendingSpawn);
            this.pendingSpawn = null;
        }

        // Apply session settings when local player is first created
        if (localPlayer && !this.playerManager.getLapCounter() && this.track.checkpoints.length > 0) {
            this.playerManager.onTrackChanged(this.track, {
                minLapMs: 10000,
                requireAllCheckpoints: true,
                trackName: this.session.trackName,
            });

            this.playerManager.setCarType(this.session.carType);
            this.playerManager.setPlayerName(this.session.playerName);
            this.playerManager.setTrackScore(this.session.scores[this.session.trackName]);
        }

        // E23.2 — spin up the ghost controller once the player id is known.
        // setTrack on every step is cheap (it short-circuits when the name
        // is unchanged) and covers in-session track switches.
        if (localPlayer && !this.ghostController) {
            this.ghostController = new GhostController(
                { playerManager: this.playerManager },
                this.session.trackName,
                localPlayer.id,
            );
            this.ghostController.setEnabled(GHOST_DEFAULT_ON);
        }
        if (this.ghostController) {
            this.ghostController.setTrack(this.session.trackName);
        }

        if (!localPlayer || !this.net.connected) {
            return;
        }

        // Update scheduler tasks
        this.scheduler.tick(stepMs);

        const actions = this.inputController.getActions();
        const compatKeys = this.inputController.getCompatKeysFromActions(actions);
        
        if (compatKeys['ArrowUp'] && compatKeys['ArrowDown'] && compatKeys['ArrowLeft'] && compatKeys['ArrowRight']) {
            localPlayer.score.driftScore = 30000;
        }

        // Capture previous position before physics update
        const prevPosForLap = { x: localPlayer.car.position.x, y: localPlayer.car.position.y };

        // Update boost system
        localPlayer.updateBoost(stepMs, actions.BOOST);
        
        // Update local player physics
        localPlayer.car.update(compatKeys, stepMs);
        localPlayer.car.interpolatePosition();
        localPlayer.score.update(localPlayer.car.velocity, localPlayer.car.angle);
        this.state.setScore(this.session.trackName, localPlayer.score);

        // Capture current position after physics update and update lap timing
        const curPosForLap = { x: localPlayer.car.position.x, y: localPlayer.car.position.y };
        const lapRes = this.playerManager.updateLapTiming(prevPosForLap, curPosForLap, Date.now(), this.session.trackName);

        // E21.3 + E21.5 — collectible pickup detection.
        // Picker effects (burst + boost) fire immediately for zero-RTT
        // feedback. List arbitration is server-authoritative when
        // connected: queue a pickup request, and the server's broadcast
        // will replace the orb with a fresh one at a new location.
        // P068 — pickup radius 25 → 125 (5× diameter); car velocity
        // passed so the burst inherits momentum (water-barrel feel) and
        // stays visible during the speed boost.
        // P068 — also CRITICAL: remove the orb locally on hit (always,
        // not just offline). Without this, the next physics tick (8ms
        // later) re-runs findPickupAt against the same orb, fires
        // another burst + boost + pickup-request → multiple bursts +
        // multiple boosts during the ~30ms server round-trip. With
        // optimistic local removal, the orb disappears immediately for
        // the picker; the next server snapshot reconciles to the
        // server's authoritative replacement at a new XY.
        const hit = COLLECTIBLES_ENABLED
            ? this.collectibleController.findPickupAt(curPosForLap.x, curPosForLap.y, 125)
            : null;
        if (hit) {
            // P069 — derive the picker's actual world-units-per-second
            // velocity from the per-step position delta, NOT car.velocity
            // (which is in internal car-physics units, not world u/sec).
            // P058's prevPos snapshot is the start-of-step pose; (position
            // - prevPos) / stepMs_sec is the right units. Without this
            // the inherited burst momentum was tiny (off by ~200×) and
            // particles looked static.
            const stepSec = Math.max(0.001, stepMs / 1000);
            const carVx = (localPlayer.car.position.x - localPlayer.car.prevPos.x) / stepSec;
            const carVy = (localPlayer.car.position.y - localPlayer.car.prevPos.y) / stepSec;
            this.particleSystem.spawnPickupBurst(hit.x, hit.y, carVx, carVy);
            localPlayer.car.velocity = applyBoostImpulse(
                localPlayer.car.velocity,
                localPlayer.car.angle,
            );
            // E29.4 — flag the boost on the next outbound PlayerState
            // so remotes can render a brief exhaust flash.
            if (this.net.connected) this.net.triggerBoostFlash(800);
            // Optimistic local removal (without spawning a local
            // replacement when online — server will provide the new orb).
            this.collectibleController.pickup(hit.id, !this.net.connected);
            if (this.net.connected) {
                this.net.queueCollectiblePickup(hit.id, hit.x, hit.y, carVx, carVy);
            }
        }
        
        // Handle lap completion popup
        if (lapRes?.lapCompleted && lapRes.lastLapMs != null && lapRes.prevBestLapMs != null) {
            const deltaMs = lapRes.lastLapMs - lapRes.prevBestLapMs;
            const deltaSeconds = Math.abs(deltaMs) / 1000;
            const sign = deltaMs < 0 ? '-' : '+';
            const text = `${sign}${deltaSeconds.toFixed(3)}s`;
            const color = deltaMs < 0 ? 'hsla(130, 80%, 60%, 1)' : 'hsla(0, 80%, 60%, 1)';

            this.worldRenderer?.addTimeDeltaPopup({
                playerId: localPlayer.id,
                offsetY: -30,
                text,
                color
            });
        }

        // E29.3 — broadcast lap-finish so other clients can show a toast
        // ("Bob — lap 2 in 1:23.45"). Server stamps finishServerMs; we
        // don't track lap-number client-side so use a monotonically
        // incrementing counter (sessions are short-lived; an absolute
        // value would need a server-anchored race id).
        if (lapRes?.lapCompleted && lapRes.lastLapMs != null && this.net.connected) {
            this.localLapNumber = (this.localLapNumber ?? 0) + 1;
            this.net.queueLapFinish({
                playerId: localPlayer.id,
                playerName: localPlayer.name,
                trackId: this.session.trackName,
                lapMs: lapRes.lastLapMs,
                lapNumber: this.localLapNumber,
            });
        }
        
        // Store current position for any other consumers
        localPlayer.lastPos = curPosForLap;

        const now = performance.now();
        if (localPlayer.car.isDrifting) {
            localPlayer.lastDriftTime = now;
        } else {
            localPlayer.score.curveScore = 0;
            if (now - localPlayer.lastDriftTime > 4000 && localPlayer.score.driftScore > 0) {
                localPlayer.score.endDrift();
            }
        }

        // E07.3: evaluate layer-transition zones BEFORE collision so the right
        // layer's boundaries are used this tick.
        const layerBeforeApply = localPlayer.car.layer;
        const fired = this.layerTransitions.apply(localPlayer.car);
        if (fired?.kind === 'ramp' && (fired.launchZVelocity ?? 0) > 0) {
            // E07.4: ramp launches the car upward
            localPlayer.car.vz = fired.launchZVelocity!;
        }
        if (liveDebug.enabled() && localPlayer.car.layer !== layerBeforeApply) {
            liveDebug.emit({
                t: performance.now(),
                kind: 'layerChange',
                from: layerBeforeApply,
                to: localPlayer.car.layer,
                pos: { x: +localPlayer.car.position.x.toFixed(1), y: +localPlayer.car.position.y.toFixed(1) },
                vel: { x: +localPlayer.car.velocity.x.toFixed(2), y: +localPlayer.car.velocity.y.toFixed(2) },
                transitionId: fired?.id ?? null,
                transitionKind: fired?.kind ?? null,
            });
        }
        // E14.2 — Layer transitions are owned exclusively by P012
        // transition polygons (LayerTransitions.apply, above). No runtime
        // geo-snap. The wallhit replay-trace probe showed geoLayerSnapTarget
        // auto-promoting the car onto bridge polygons at figure-8 crossings,
        // putting the car on the wrong layer for the next collision check.

        // E07.4: integrate vertical motion. Gravity is per-second, so multiply by stepMs/1000.
        const dt = stepMs / 1000;
        const GRAVITY_PER_SEC = 1500; // tuning: feels like a Mario Kart "small jump"
        if (localPlayer.car.z > 0 || localPlayer.car.vz !== 0) {
            localPlayer.car.vz -= GRAVITY_PER_SEC * dt;
            localPlayer.car.z += localPlayer.car.vz * dt;
            if (localPlayer.car.z <= 0) {
                localPlayer.car.z = 0;
                localPlayer.car.vz = 0;
                // Small velocity damp on landing — feels like a thud
                localPlayer.car.velocity = localPlayer.car.velocity.mult(0.95);
            }
        }

        // Skip wall collisions while airborne — you're flying OVER the layer.
        if (localPlayer.car.z <= 0) {
            let wallHit = this.track.getWallHit(localPlayer.car);
            if (wallHit !== null) {
                localPlayer.car.velocity = localPlayer.car.velocity.mult(0.99);
                let pushBack = wallHit.normalVector.mult(Math.abs(localPlayer.car.carType.dimensions.length / 2 - wallHit.distance) * .4);
                localPlayer.car.position = localPlayer.car.position.add(pushBack.mult(4));
                localPlayer.car.velocity = localPlayer.car.velocity.add(pushBack);
                localPlayer.score.endDrift()
            }
        }

        // Update dynamic zoom based on car speed
        this.worldScale = this.zoom.update(localPlayer.car.velocity.mag());
        this.camera.setScale(this.worldScale);

        // Update particles
        if (this.particleSystem) {
            const players = this.playerManager.getPlayers();
            const carVelNearFn = (x: number, y: number) => {
                let nearestCar = null;
                let nearestDist = 200;
                
                for (const player of Object.values(players)) {
                    const dist = Math.sqrt(
                        Math.pow(player.car.position.x - x, 2) + 
                        Math.pow(player.car.position.y - y, 2)
                    );
                    if (dist < nearestDist) {
                        nearestCar = player.car;
                        nearestDist = dist;
                    }
                }
                
                return nearestCar ? { vx: nearestCar.velocity.x, vy: nearestCar.velocity.y } : null;
            };

            const viewRect = {
                x: -this.camera.position.x,
                y: -this.camera.position.y,
                w: this.canvasSize.width / this.worldScale,
                h: this.canvasSize.height / this.worldScale
            };

            this.particleSystem.update(stepMs, carVelNearFn, viewRect);
        }
    }

    private _lastRenderT = 0;

    private renderFrame(now: number = performance.now()): void {
        // P060 — wall-clock dt between render frames, used by Camera so
        // its lerp is frame-rate independent. First-frame guard keeps
        // the initial frame from snapping the camera to the player.
        const renderDtMs = this._lastRenderT > 0 ? Math.max(0, now - this._lastRenderT) : 1000 / 60;
        this._lastRenderT = now;
        // E21 — recompute light + atmosphere + shadow strength every
        // render frame so the slider override applies even when the
        // sim loop is paused (probes, editor pause). E36.1 — manager
        // does the recompute now.
        this.dayCycle.derive();

        if (this.modeManager?.isBuildMode()) {
            this.editorManager?.render();
            return;
        }

        const localPlayer = this.playerManager.getLocalPlayer();
        const players = this.playerManager.getPlayers();

        if (!players || !localPlayer || !this.net.connected || !this.worldRenderer) {
            return;
        }
        
        // P058 — interpolate the local car between the last two physics
        // ticks so its visible pose stays smooth at vsync rates. Physics
        // runs at 120Hz (STEP_MS=8.33), render at vsync (~60Hz or higher);
        // without this the car only moves on physics ticks while the
        // camera lerps every render frame → visible wobble against the
        // moving viewport.
        // We TEMPORARILY mutate car.position/angle for the render path,
        // then restore the authoritative physics state after. That keeps
        // physics + collision authoritative on integer ticks while the
        // visible pose is smoothly interpolated.
        const car = localPlayer.car;
        const alpha = this.loop
            ? Math.max(0, Math.min(1, this.loop.getInterpAlpha()))
            : 1;
        const savedX = car.position.x;
        const savedY = car.position.y;
        const savedA = car.angle;
        if (alpha < 1) {
            car.position.x = car.prevPos.x + (savedX - car.prevPos.x) * alpha;
            car.position.y = car.prevPos.y + (savedY - car.prevPos.y) * alpha;
            // Shortest-arc angle lerp.
            let dA = savedA - car.prevAngle;
            while (dA > Math.PI) dA -= Math.PI * 2;
            while (dA < -Math.PI) dA += Math.PI * 2;
            car.angle = car.prevAngle + dA * alpha;
        }

        // Update camera with current world scale
        this.camera.setScale(this.worldScale);
        this.camera.moveTowards(car.position, renderDtMs);

        const renderTime = this.net.getServerTime() - REMOTE_INTERPOLATION_DELAY_MS;
        this.playerManager.interpolateRemotes(renderTime, renderTime - 1000, this.net.socketId);
        const trailRenderTimeMs = renderTime;

        this.checkIdlePlayers();

        // Handle trails overdraw counter — E13.5 uniform alpha-fade wash.
        // The old overlayImage(surface, 0.1) wash worked ONLY where the
        // surface had opaque content (it just blended trails toward the
        // surface colour). Where the surface was transparent (off-track,
        // or where this layer's chunks don't reach), trails never faded —
        // they stayed vivid forever. That produced the user-reported
        // "hard cut at bridge boundary": trails on the bridge fade to
        // grey-on-grey (invisible), trails off the road stay vivid
        // (visible). destination-out fade applies uniformly to every
        // pixel regardless of what's drawn underneath, so trails fade
        // at the same rate everywhere. Slow rate (0.04) keeps the cool
        // fade-over-time look without making trails invisible in seconds.
        if (this.trailsOverdrawCounter > 200) {
            this.trailsOverdrawCounter = 0;
            for (const [, trailsCanvas] of this.trailsByLayer) {
                trailsCanvas.fadeOut(0.04);
            }
        } else {
            this.trailsOverdrawCounter += 1;
        }

        // Use WorldRenderer to draw the frame
        this.worldRenderer.drawFrame(this.ctx, {
            localPlayer,
            players,
            showCheckpoints: this.showCheckpoints,
            lapCounter: this.playerManager.getLapCounter(),
            track: this.track,
            worldScale: this.worldScale,
            frameStepMs: this._lastStepMs,
            trailRenderTimeMs,
            decorations: this.decorations,
            localPlayerLayer: localPlayer.car.layer ?? 0,
            deepBackground: this.deepBackgroundConfig,
            layerTransitions: this.layerTransitions,
            // P064 — `?noDaytime=1` (or window.__SWAYTRACE_NODAYTIME__
            // = true in DevTools) suppresses the day-cycle: light goes
            // undefined → shadow pass short-circuits, atmosphere goes
            // undefined → no multiply tint overlay. Lets the user A/B
            // the entire shadow + atmosphere subsystem perf in isolation.
            light: (window as unknown as { __SWAYTRACE_NODAYTIME__?: boolean }).__SWAYTRACE_NODAYTIME__
                ? undefined : this.dayCycle.getCurrentLight(),
            atmosphere: (window as unknown as { __SWAYTRACE_NODAYTIME__?: boolean }).__SWAYTRACE_NODAYTIME__
                ? undefined : this.dayCycle.getCurrentAtmosphere(),
            shadowStrength: this.dayCycle.getCurrentShadowStrength(),
            backgroundLayers: this.currentBackgroundLayers,
            collectibles: COLLECTIBLES_ENABLED ? this.collectibleController.getActive() : undefined,
            // E23.3 — best-lap ghost pose. Lap-clock comes from
            // LapCounter.state.currentLapStartMs which advances on every
            // start-line crossing (auto-restart) and the sampler returns
            // null when t > totalMs (vanish after finish).
            ghostFrame: this.sampleGhostFrame(),
            // E24.1 — auto-placed street lamps from the track centerline.
            // Bulb brightness driven by night-strength below.
            streetLamps: this.track.getStreetLamps(),
            // E24.4 — invert of shadow strength: 0 at noon, ~1 at night.
            // Also drives the PointLightGL composite alpha (story 24.4).
            nightStrength: (window as unknown as { __SWAYTRACE_NODAYTIME__?: boolean }).__SWAYTRACE_NODAYTIME__
                ? 0
                : Math.max(0, Math.min(1, 1 - this.dayCycle.getCurrentShadowStrength())),
        });

        // P058 — restore the authoritative physics pose. Any code that
        // reads car.position after this point (lap timing, score, etc.)
        // gets the physics value, not the interpolated render value.
        if (alpha < 1) {
            car.position.x = savedX;
            car.position.y = savedY;
            car.angle = savedA;
        }

        // Update UI with scores
        const scores = this.playerManager.updateScoresForUI();
        this.ui.updateScores(scores);

        // Update HUD with best lap from LapCounter instead of Player
        const lapCounter = this.playerManager.getLapCounter();
        const bestLapMs = lapCounter?.getState().bestLapMs ?? null;
        
        let currentLapTime = null;
        if (lapCounter) {
            const state = lapCounter.getState();
            if (state.currentLapStartMs !== null) {
                currentLapTime = Date.now() - state.currentLapStartMs;
            }
        }
        
        const boost = {
            charge: localPlayer.boostCharge,
            max: localPlayer.BOOST_MAX,
            active: localPlayer.boostActive
        };
        
        // E23.4 — live gap to ghost. Null when ghost disabled / no PB /
        // lap not started. Positive ms = behind, negative = ahead.
        let ghostDeltaMs: number | null = null;
        if (this.ghostController) {
            const lapState = this.playerManager.getLapCounter()?.getState();
            if (lapState?.currentLapStartMs != null) {
                const lapClock = Date.now() - lapState.currentLapStartMs;
                ghostDeltaMs = this.ghostController.gapMs(localPlayer.car.position, lapClock);
            }
        }

        const lap = {
            best: bestLapMs,
            last: localPlayer.lapLastMs,
            current: currentLapTime,
            ghostDelta: ghostDeltaMs,
        };

        this.ui.updateHUD({ boost, lap });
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
                onEditorExport: ({ bundle, scaledMapSize, finishSpawn }) =>
                    this.handleEditorExport(bundle, scaledMapSize, finishSpawn),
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

    private handleEditorExport(bundle: ReturnType<EditorManager['toBundleAndNormalize']>['bundle'], scaledMapSize: Dimensions, finishSpawn: { x: number; y: number; angle: number } | null): void {
        this.trackLifecycle.handleEditorExport(bundle, scaledMapSize, finishSpawn);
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

    loadTrack(name: string, options: { skipStateUpdate?: boolean } = {}) {
        this.trackLifecycle.loadTrack(name, options);
    }

    // E36.1 — day-cycle public API delegates to the manager.
    public setTimeOfDayOverride(t: number | null): void { this.dayCycle.setOverride(t); }
    public getActiveTimeOfDay(): number { return this.dayCycle.getActive(); }
    public isDayCycleAuto(): boolean { return this.dayCycle.isAuto(); }

    private applyLayerTransitions(name: string): void {
        this.trackLifecycle.applyLayerTransitions(name);
    }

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

    /**
     * E11.1 — Re-paint the full trackCanvas (used by the trails wash + as
     * a fallback) AND the per-layer canvases (used by WorldRenderer for
     * dynamic alpha when the player drives near a higher layer's chunk).
     * Called on init and after each layered-track switch.
     */
    private rerenderTrack(): void {
        this.trackLifecycle.rerenderTrack();
    }

    private applyExtraRegions(name: string): void {
        this.trackLifecycle.applyExtraRegions(name);
    }

    private setPlayerName(name: string) {
        this.state.updatePlayerName(name);
        // PlayerManager updates via the session:updated subscription in setup().
    }

    async publishCurrentTrackIfLocal(): Promise<string> {
        return this.trackLifecycle.publishCurrentTrackIfLocal();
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
