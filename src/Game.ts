import { lightForTime, atmosphereForTime, shadowStrengthForTime, advanceTime } from "./lighting/DayCycle";
import { mountDayCycleHUDIfDebug } from "./runtime/ui/DayCycleHUD";
import Car from "./components/Car/Car";
import {Dimensions, gaussianRandom, loadImage, lerp, clamp} from "./utils/Utils";
import {InputController, InputType} from "./InputController";
import Track from "./components/Playfield/Track";
import MiniMap from "./components/Playfield/MiniMap";
import Camera from "./components/Camera/Camera";
import Player, { TrailStamp } from "./components/Player/Player";
import { NetworkController, REMOTE_INTERPOLATION_DELAY_MS } from "./net/NetworkController";
import { SessionClient, SessionSnapshot } from "./net/SessionClient";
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
import { GHOST_DEFAULT_ON, persistGhostVisible } from "./race/ghostConfig";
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
import { fetchSharedTrack, isSharedTrackId, localIdForShared } from "./net/TrackSharingClient";
import type { TrackDecoration, LayerTransition, TrackRegion } from "./editor/EditorState";
import { LayerTransitionController } from "./race/LayerTransitionController";
import { chunkByLayer, generateCheckpointsFromCenterline } from "./editor/LayerChunker";
import { resolveLight } from "./editor/lightStore";
import { presetToLayers } from "./editor/backgroundPresets";
import {EDITOR_GRID_SIZE, EDITOR_TO_WORLD_SCALE} from "./config/Scale";
import { mountUI } from "./ui/mount";
import { GameLoop } from "./core/GameLoop";
import { Scheduler } from "./core/Scheduler";
import { STEP_MS, MAX_STEPS, ZOOM_MIN_RELATIVE, SPEED_FOR_MIN_ZOOM, ZOOM_SMOOTH } from "./config/GameConfig";
import { ZoomController } from "./render/ZoomController";
import { WorldRenderer } from "./render/WorldRenderer";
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
    private currentLight: { angle: number; elevation: number } = { angle: 135, elevation: 0.6 };
    // E21 — day cycle. timeOfDay ∈ [0, 1); 0=midnight, 0.5=noon. When
    // dayCycleEnabled is true the sim tick advances timeOfDay by
    // dtMs/DAY_DURATION_MS and overwrites currentLight with the sun
    // position for that t. When timeOfDayOverride is set, the slider
    // pins time-of-day to a fixed value (auto-tick paused).
    private timeOfDay: number = 0.5;
    private timeOfDayOverride: number | null = null;
    private dayCycleEnabled: boolean = true;
    private currentAtmosphere: { r: number; g: number; b: number; a: number } = { r: 255, g: 255, b: 255, a: 0 };
    private currentShadowStrength: number = 1.0;
    // E20 — editable background layers for this track. Re-read on
    // track load; empty ⇒ renderer falls back to legacy preset bg.
    private currentBackgroundLayers: import('./editor/EditorState').BackgroundLayer[] = [];
    // Spawn point captured by loadTrack — applied to the local car on the
    // first simStep tick after creation (the local player doesn't exist yet
    // during the initial loadTrack call).
    private pendingSpawn: { x: number; y: number; angle: number; layer?: number } | null = null;
    // E28.6 — last pose we POSTed to /session. Used to skip the
    // periodic save when nothing has changed (idle car, paused tab).
    private lastSavedPose: { x: number; y: number; angle: number; layer: number; trackId: string; carType: string } | null = null;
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
    private sessionSnapshot: SessionSnapshot | null = null;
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
        const sharedTrackName = await this.bootstrapSharedTrackFromUrl();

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
        this.sessionSnapshot = snapshot;
        if (worldClock) {
            this.worldClock = {
                worldStartEpochMs: worldClock.worldStartEpochMs,
                cycleMs: worldClock.cycleMs,
            };
            this.timeOfDay = this.serverTimeOfDay();
        }

        this.session = this.state.ensureSession();
        if (sharedTrackName) {
            this.state.updateTrack(sharedTrackName);
        } else if (this.sessionSnapshot?.trackId) {
            this.state.updateTrack(this.sessionSnapshot.trackId);
        }
        if (this.sessionSnapshot?.carType) {
            this.state.updateCarType(this.sessionSnapshot.carType);
        }
        // E28.4 — seed PlayerManager's best-lap cache from the snapshot
        // BEFORE the first loadTrack so the lap counter, ghost, and
        // best-lap HUD start with the saved values instead of fresh-zero.
        this.playerManager.attachSessionClient(this.sessionClient, this.sessionSnapshot);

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
                    const ready = await this.ensureTrackAvailableLocally(trackId);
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
            this.maybeSavePose();
        });
        // Unload-time beacon — sendBeacon is the only API that reliably
        // fires during visibilitychange='hidden' / pagehide. Without it
        // a tab-close right after movement would skip the last 2 s of
        // pose updates.
        if (typeof window !== 'undefined' && typeof document !== 'undefined') {
            const beaconSave = () => {
                const pose = this.currentPoseSnapshot();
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

        // P077 — default OFF. The always-on minimap (on the game canvas)
        // and BestLapDisplay (P076, rendered unconditionally in AppUI)
        // are visible regardless; everything else (scoreboard, inputs)
        // only appears once the user presses U.
        // E33.4 — per-panel hotkeys replace the single P073 master U
        // toggle. Each flag has its own key now:
        //   KeyH → master chrome (SessionPanel + player-controls icon)
        //   KeyU → HighscorePanel
        //   KeyL → LeaderboardPanel
        // Defaults: chrome on, Highscore + Leaderboard off.
        let chromeVisible = true;
        let highscoreOpen = false;
        let leaderboardOpen = false;
        this.inputController.handleKey('KeyH', () => {
            chromeVisible = !chromeVisible;
            this.ui.setVisible(chromeVisible);
        });
        this.inputController.handleKey('KeyU', () => {
            highscoreOpen = !highscoreOpen;
            this.ui.setHighscoreOpen(highscoreOpen);
        });
        this.inputController.handleKey('KeyL', () => {
            leaderboardOpen = !leaderboardOpen;
            this.ui.setLeaderboardOpen(leaderboardOpen);
        });
        this.inputController.handleKey('KeyC', () => {
            this.showCheckpoints = !this.showCheckpoints;
        });

        this.inputController.handleKey('KeyT', () => {
            this.eventBus.emit('ui:openTrackManager', { source: 'keyboard' });
        });

        this.inputController.handleKeyP(() => {
            this.modeCoordinator?.toggle();
        });
        
        this.inputController.handleKey('KeyN', () => {
            this.createTrackFromBestLap();
        });

        // E23.2 — toggle the best-lap ghost. Persists to localStorage so
        // the choice survives reloads; default is ON unless `?noghost=1`
        // was set on the URL.
        this.inputController.handleKey('KeyG', () => {
            if (!this.ghostController) return;
            const next = !this.ghostController.isEnabled();
            this.ghostController.setEnabled(next);
            persistGhostVisible(next);
        });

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
        if (this.dayCycleEnabled && this.timeOfDayOverride === null) {
            // P089 — server clock wins when available, otherwise fall
            // back to local stepwise advance so the game still cycles
            // when the server is unreachable.
            this.timeOfDay = this.worldClock
                ? this.serverTimeOfDay()
                : advanceTime(this.timeOfDay, stepMs);
        }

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
            this.applySpawnTo(localPlayer, this.pendingSpawn);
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
        // sim loop is paused (probes, editor pause).
        const activeT = this.timeOfDayOverride ?? this.timeOfDay;
        this.currentLight = lightForTime(activeT);
        this.currentAtmosphere = atmosphereForTime(activeT);
        this.currentShadowStrength = shadowStrengthForTime(activeT);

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
                ? undefined : this.currentLight,
            atmosphere: (window as unknown as { __SWAYTRACE_NODAYTIME__?: boolean }).__SWAYTRACE_NODAYTIME__
                ? undefined : this.currentAtmosphere,
            shadowStrength: this.currentShadowStrength,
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
                : Math.max(0, Math.min(1, 1 - this.currentShadowStrength)),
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
                angle: this.currentLight.angle,
                elevation: this.currentLight.elevation,
                shadowStrength: this.currentShadowStrength,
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
            light: { ...this.currentLight },
            shadowStrength: this.currentShadowStrength,
        });
    }

    private handleEditorExport(bundle: ReturnType<EditorManager['toBundleAndNormalize']>['bundle'], scaledMapSize: Dimensions, finishSpawn: { x: number; y: number; angle: number } | null): void {
        Serializer.saveToLocalStorage(bundle);
        TrackData.refreshCustomTracks();

        this.applyMapSize(scaledMapSize);
        this.state.updateTrack(bundle.id);
        this.loadTrack(bundle.id, { skipStateUpdate: true });

        const localPlayer = this.playerManager.getLocalPlayer();
        if (finishSpawn && localPlayer) {
            localPlayer.car.position.x = finishSpawn.x;
            localPlayer.car.position.y = finishSpawn.y;
            localPlayer.car.angle = finishSpawn.angle;
        }

        this.playerManager.resetLapCounter();
    }

    setWorldScale(scale: number): void {
        this.worldScale = scale;
        this.zoomBaseline = scale;
        this.zoom.setBaseline(scale);
        this.camera.setScale(scale);
    }

    private applyMapSize(size: Dimensions): void {
        if (size.width === this.mapSize.width && size.height === this.mapSize.height) {
            return;
        }

        this.mapSize = { ...size };
        // P080 — Track held a stale mapSize from construction time, which
        // broke the lighting bake's worldRect on any non-default-size
        // track. Propagate explicitly.
        this.track?.setMapSize(this.mapSize);

        this.playModeController?.applyMapSize(this.mapSize, this.trackCanvas, this.miniMapCanvas);
        
        this.trackCtx = this.trackCanvas.getContext('2d')!;
        this.trackCtx.globalAlpha = 1;
        
        // E13.2 — clear all per-layer trails canvases; the new map size
        // means previously-tiled trails would be misaligned. Lazy
        // recreation happens at first emission per layer.
        this.trailsByLayer.clear();

        if (this.session) {
            let backgroundData = new BackgroundData();
            backgroundData.getLayers('jungle').then((layers) => {
                this.background = new Background({
                    mapSize: this.mapSize,
                    layers: layers
                });
                if (this.worldRenderer) {
                    this.worldRenderer.setBackground(this.background);
                }
            });
        }
    }

    setCarType(carTypeName: string) {
        this.state.updateCarType(carTypeName);
        // PlayerManager updates via the session:carChanged subscription in setup().
    }

    loadTrack(name: string, options: { skipStateUpdate?: boolean } = {}) {
        try {
            if (!options.skipStateUpdate) {
                this.state.updateTrack(name);
            }
            // P094 — host authority: when I'm hosting a room, any local
            // track switch (UI dropdown, "Load" from the manager, etc.)
            // also pushes the new trackId to the room so joiners follow.
            // Local-only `custom_*` tracks get published first so the
            // shared id is what we propagate. Best-effort; failures
            // don't block the local load.
            if (this.roomController?.isHost && this.roomController.currentRoomId !== this.sessionClient.getSessionId()) {
                const roomId = this.roomController.currentRoomId;
                void (async () => {
                    try {
                        const publishable = await this.publishCurrentTrackIfLocal();
                        if (publishable && publishable !== name) {
                            // The publish swapped the local id to shared_*;
                            // re-load that so we end up on the same id we
                            // announce to the room.
                            this.loadTrack(publishable);
                            return;
                        }
                        await this.roomController?.setTrack(publishable || name);
                    } catch (err) {
                        console.warn('[host] failed to propagate track to room', err);
                    }
                })();
            }

            const trackData = TrackData.getByName(name);
            this.applyMapSize(trackData.mapSize || this.mapSize);
            
            this.playModeController?.applyTrack(name, this.trackCtx);
            
            if (this.miniMap) {
                this.playModeController?.setMiniMap(this.miniMap, this.miniMapCtx);
                if (this.worldRenderer) {
                    this.worldRenderer.setMiniMap(this.miniMap);
                }
            }
            
            this.playerManager.onTrackChanged(this.track, {
                minLapMs: 10000,
                requireAllCheckpoints: true,
                trackName: name,
            });

            // E07.1: load decorations from the bundle (custom tracks only — built-ins have none).
            this.decorations = this.loadDecorationsForTrack(name);
            // E07.2: install extra layer regions and redraw the track surface.
            this.applyExtraRegions(name);
            // E21.2 — seed the collectible list once the centerline is
            // available (applyExtraRegions installs it on Track). For
            // empty/legacy tracks without a centerline, the controller
            // stays empty and the render pass no-ops.
            // Gated behind COLLECTIBLES_ENABLED (E21 disabled per user
            // 2026-05-30; flip the flag in collectibles/config.ts or
            // pass `?collectibles=1` to the URL to re-enable).
            if (COLLECTIBLES_ENABLED) {
                this.collectibleController.setCenterline(this.track.getCenterlineForSpawn());
            }
            // Chunked geometry exists only after applyExtraRegions runs — the
            // minimap was painted with empty/legacy bounds; repaint it now.
            if (this.miniMap && this.miniMapCtx) {
                this.miniMap.initBackground(this.miniMapCtx);
            }
            // E07.3: install layer-transition zones.
            this.applyLayerTransitions(name);
            // E07.7: load deep-background config.
            this.deepBackgroundConfig = this.loadDeepBackgroundForTrack(name);
            // E19.1: resolve light (per-track override falling back to
            // localStorage global default).
            this.currentLight = this.loadLightForTrack(name);
            // E20: load editable background layers (auto-migrated from
            // legacy preset string by EditorState.fromBundle).
            this.currentBackgroundLayers = this.loadBackgroundLayersForTrack(name);
        } catch (error) {
            console.error('Failed to load track:', name, error);
        }
    }

    private loadDeepBackgroundForTrack(name: string): { layer: number; sprite: string; depth: number } | undefined {
        if (!Integrations.isCustomTrack(name)) return undefined;
        const bundle = Integrations.getCustomTrackBundle(name);
        return bundle?.deepBackground ? { ...bundle.deepBackground } : undefined;
    }

    /**
     * E21 — day-cycle controls (called by editor lighting slider /
     * AgentFacade). Pin the time-of-day to a fixed value (auto-cycle
     * pauses) or release back to auto.
     */
    public setTimeOfDayOverride(t: number | null): void {
        if (t === null) {
            this.timeOfDayOverride = null;
            return;
        }
        this.timeOfDayOverride = ((t % 1) + 1) % 1;
    }

    /** Current time-of-day (active value — override if set, else cycle). */
    public getActiveTimeOfDay(): number {
        return this.timeOfDayOverride ?? this.timeOfDay;
    }

    /** Is the auto day-cycle active (= no slider override)? */
    public isDayCycleAuto(): boolean {
        return this.timeOfDayOverride === null;
    }

    private loadLightForTrack(name: string): { angle: number; elevation: number } {
        const bundle = Integrations.isCustomTrack(name) ? Integrations.getCustomTrackBundle(name) : undefined;
        return resolveLight(bundle?.light);
    }

    private loadBackgroundLayersForTrack(name: string): import('./editor/EditorState').BackgroundLayer[] {
        if (!Integrations.isCustomTrack(name)) return [];
        const bundle = Integrations.getCustomTrackBundle(name);
        if (!bundle) return [];
        if (bundle.backgroundLayers && bundle.backgroundLayers.length > 0) {
            return bundle.backgroundLayers.map(b => ({ ...b }));
        }
        // Fall back to the preset migration (matches EditorState.fromBundle).
        return presetToLayers(bundle.background);
    }

    private loadDecorationsForTrack(name: string): TrackDecoration[] {
        if (!Integrations.isCustomTrack(name)) {
            return [];
        }
        const bundle = Integrations.getCustomTrackBundle(name);
        if (!bundle?.decorations) {
            return [];
        }
        // Decorations are stored in editor units; convert to world units.
        const s = EDITOR_TO_WORLD_SCALE;
        return bundle.decorations.map(d => ({
            ...d,
            x: d.x * s,
            y: d.y * s,
            scale: (d.scale ?? 1) * s,
        }));
    }

    private applyLayerTransitions(name: string): void {
        if (!Integrations.isCustomTrack(name)) {
            this.layerTransitions.setTransitions([]);
            this.track.setRampPolygons([]);
            this.rerenderTrack();
            return;
        }
        const bundle = Integrations.getCustomTrackBundle(name);
        if (!bundle) {
            this.layerTransitions.setTransitions([]);
            this.track.setRampPolygons([]);
            this.rerenderTrack();
            return;
        }
        const s = EDITOR_TO_WORLD_SCALE;
        const collected: LayerTransition[] = [];

        // E07.5: auto-derived seam transitions at every layer-change in the centerline.
        const hasLayeredNodes = bundle.centerPath.some(n => (n.layer ?? 0) !== 0);
        if (hasLayeredNodes && bundle.centerPath.length >= 2) {
            const path = new EditorPath();
            path.setNodes(bundle.centerPath);
            const samples = path.resampleWithParams(bundle.resampleN);
            const widthSeries = samples.map((_, i) => {
                const profileIdx = Math.min(bundle.widthProfile.length - 1, i);
                return bundle.widthProfile[profileIdx] ?? 1;
            });
            const { autoTransitions } = chunkByLayer({
                centerPath: bundle.centerPath,
                samples,
                defaultWidth: bundle.defaultWidth,
                widthProfile: widthSeries,
                seamOverrides: bundle.seamOverrides,
                nodeArcLengthFractions: path.getNodeArcLengthFractions(),
            });
            collected.push(...autoTransitions);
        }

        // Plus any manually authored transitions in the bundle.
        if (bundle.transitions) {
            collected.push(...bundle.transitions);
        }

        if (collected.length === 0) {
            this.layerTransitions.setTransitions([]);
            this.track.setRampPolygons([]);
            this.rerenderTrack();
            return;
        }

        const scaled: LayerTransition[] = collected.map(t => ({
            ...t,
            polygon: t.polygon.map(p => [p[0] * s, p[1] * s]),
            renderExtension: t.renderExtension !== undefined ? t.renderExtension * s : undefined,
        }));
        this.layerTransitions.setTransitions(scaled);
        // E18.4 — Track applies the renderExtension asymmetrically per
        // canvas: on the LOW layer's canvas, push the carve forward
        // (toward the high layer's side) so the LOW chunk's forward
        // overlap stub is removed; on the HIGH layer's canvas, push
        // backward. Gameplay polygon stays untouched.
        this.track.setRampPolygons(
            scaled
                .filter(t => t.fromLayer !== t.toLayer && t.polygon.length >= 4)
                .map(t => ({
                    polygon: t.polygon,
                    fromLayer: t.fromLayer,
                    toLayer: t.toLayer,
                    renderExtension: t.renderExtension ?? 0,
                })),
        );
        this.rerenderTrack();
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
        this.renderLayerCanvases();
        // Composite per-layer canvases into the full trackCanvas at alpha
        // 1.0. The trails wash (Game.ts:552 overlayImage) periodically
        // repaints this onto the trails layer — if we used the unclipped
        // track.draw output instead, the lower-layer walls clipped out in
        // drawLayer would reappear at the bridge crossing on every wash.
        this.trackCtx.clearRect(0, 0, this.trackCanvas.width, this.trackCanvas.height);
        if (this.trackLayerCanvases) {
            for (const layer of this.track.getUsedRenderLayers()) {
                const c = this.trackLayerCanvases.get(layer);
                if (c) this.trackCtx.drawImage(c, 0, 0);
            }
        }
        this.worldRenderer?.setLayerCanvases(this.trackLayerCanvases);
    }

    private renderLayerCanvases(): void {
        // Allocate ONE canvas per ROAD layer (chunks only). Terrain layers
        // are painted directly in the composite pass — they don't need a
        // map-sized canvas. With 20 mountains spanning 16 layers this
        // saves Gigabytes of canvas memory.
        const layers = this.track.getRoadLayers();
        const map = new Map<number, HTMLCanvasElement>();
        for (const layer of layers) {
            const c = document.createElement('canvas');
            c.width = this.mapSize.width;
            c.height = this.mapSize.height;
            const cx = c.getContext('2d');
            if (!cx) continue;
            cx.globalAlpha = 1;
            this.track.drawLayer(cx, layer);
            map.set(layer, c);
        }
        this.trackLayerCanvases = map;
    }

    private applyExtraRegions(name: string): void {
        if (!Integrations.isCustomTrack(name)) {
            this.track.setExtraRegions([]);
            this.track.setSuppressPrimary(false);
            this.track.setCenterlineAnnotations([], []);
            this.rerenderTrack();
            return;
        }
        const bundle = Integrations.getCustomTrackBundle(name);
        if (!bundle) {
            this.track.setExtraRegions([]);
            this.track.setSuppressPrimary(false);
            this.track.setCenterlineAnnotations([], []);
            this.rerenderTrack();
            return;
        }

        const s = EDITOR_TO_WORLD_SCALE;
        const collected: TrackRegion[] = [];
        let suppressPrimary = false;

        // Fig-8 fix: chunker now emits all-layer ribbons when any layered nodes exist.
        if (bundle.centerPath.length >= 2) {
            const path = new EditorPath();
            path.setNodes(bundle.centerPath);
            const samples = path.resampleWithParams(bundle.resampleN);
            const widthSeries = samples.map((_, i) => {
                const profileIdx = Math.min(bundle.widthProfile.length - 1, i);
                return bundle.widthProfile[profileIdx] ?? 1;
            });
            const { extraRegions, chunked, sampleAnnotations } = chunkByLayer({
                centerPath: bundle.centerPath,
                samples,
                defaultWidth: bundle.defaultWidth,
                widthProfile: widthSeries,
                seamOverrides: bundle.seamOverrides,
                nodeArcLengthFractions: path.getNodeArcLengthFractions(),
            });
            if (chunked) {
                collected.push(...extraRegions);
                suppressPrimary = true; // primary bounds is wrong for layered/self-crossing
                // Forward centerline samples + per-sample annotations
                // (in world units) so the runtime can ask geometric
                // questions (Track.isUnderRealBridgeCrossing, etc.).
                const worldSamples = samples.map(sm => ({ x: sm.x * s, y: sm.y * s }));
                this.track.setCenterlineAnnotations(worldSamples, sampleAnnotations);
                // E17 — width metadata for road grain rendering.
                this.track.setCenterlineWidths((bundle.defaultWidth / 2) * s, widthSeries);
                // Replace the DTW-based checkpoint generator (which expects
                // outer+inner of a single track) with centerline-derived
                // checkpoints — robust for any closed centerline including
                // self-crossing figure-8s.
                const halfWidth = bundle.defaultWidth / 2;
                const stride = Math.max(1, Math.floor(samples.length / 16));
                const ckpts = generateCheckpointsFromCenterline(samples, halfWidth, widthSeries, stride)
                    .map(c => ({
                        ...c,
                        a: { x: c.a.x * s, y: c.a.y * s },
                        b: { x: c.b.x * s, y: c.b.y * s },
                    }));
                this.track.setCheckpoints(ckpts);
                // Reset lap counter against the new checkpoint set.
                this.playerManager.onTrackChanged(this.track, {
                    minLapMs: 10000,
                    requireAllCheckpoints: true,
                    trackName: name,
                });

                // Teleport the local car onto the start checkpoint so it spawns
                // ON the track (PlayerManager hardcodes (500, 1900) otherwise).
                const start = ckpts[0];
                if (start) {
                    const dx = start.b.x - start.a.x;
                    const dy = start.b.y - start.a.y;
                    const startSpawn: { x: number; y: number; angle: number; layer?: number } = {
                        x: (start.a.x + start.b.x) / 2,
                        y: (start.a.y + start.b.y) / 2,
                        angle: Math.atan2(dy, dx) + Math.PI / 2,
                    };
                    // E28.6 — if the bootstrap snapshot has a pose saved
                    // for THIS exact trackId, restore it instead of the
                    // start line (zero velocity, matching layer). When
                    // the trackId differs (e.g. user picked a new track
                    // since the save), the start line wins.
                    const restored = this.poseForLoadedTrack(this.session.trackName);
                    const spawn = restored ?? startSpawn;
                    this.pendingSpawn = spawn;
                    const lp = this.playerManager.getLocalPlayer();
                    if (lp) this.applySpawnTo(lp, spawn);
                }
            }
        }

        // E07.2: explicit independent regions in the bundle (Case B authoring).
        if (bundle.regions) {
            collected.push(...bundle.regions);
        }

        const scaled = collected.map(region => ({
            layer: region.layer,
            boundaries: region.boundaries.map(ring => ring.map(pt => [pt[0] * s, pt[1] * s])),
            strokes: region.strokes?.map(line => line.map(pt => [pt[0] * s, pt[1] * s])),
            bridgeOver: region.bridgeOver ?? false,
        }));
        this.track.setExtraRegions(scaled);
        this.track.setSuppressPrimary(suppressPrimary);
        // E15 — scale terrain features (authored in editor units) to world units.
        const terrain = (bundle.terrainFeatures ?? []).map(t => ({
            ...t,
            x: t.x * s,
            y: t.y * s,
            baseRadius: t.baseRadius * s,
        }));
        this.track.setTerrainFeatures(terrain);

        // E24.4 — kick the lighting bake. setLightingTrackName feeds the
        // localStorage perf-gate cache; bakeLighting(false) respects it
        // (skips auto-bake when prior measurement > 200ms; user-clicked
        // editor button passes force=true).
        this.track.setLightingTrackName(this.session.trackName || 'unknown');
        const lightBakeMs = this.track.bakeLighting(false);
        if (lightBakeMs > 0) {
            console.log(`[lighting] baked in ${lightBakeMs.toFixed(1)}ms`);
        } else if (lightBakeMs === -1 && this.track.getStreetLamps().length > 0) {
            console.log('[lighting] auto-bake skipped (use editor Rebake button)');
        }

        this.rerenderTrack();
    }

    private setPlayerName(name: string) {
        this.state.updatePlayerName(name);
        // PlayerManager updates via the session:updated subscription in setup().
    }

    /**
     * P094 — ensure the current track is fetchable by other players.
     * Built-ins are server-known by name. `shared_*` is already on the
     * server. `custom_*` is local-only — publish it, save the response
     * locally as `shared_<id>`, swap the session to the shared id, and
     * return that id. Used by the host flow before creating a room so
     * joiners can auto-download what they don't have.
     */
    async publishCurrentTrackIfLocal(): Promise<string> {
        const current = this.session?.trackName ?? '';
        if (!current) return current;
        // Built-in / already-shared → nothing to do.
        if (!Integrations.isCustomTrack(current)) return current;
        if (current.startsWith('shared_')) return current;

        const bundle = Integrations.getCustomTrackBundle(current);
        if (!bundle) return current;
        try {
            const { publishSharedTrack, localIdForShared } = await import('./net/TrackSharingClient');
            const result = await publishSharedTrack(bundle);
            if (!result || !result.id) return current;
            const sharedLocalId = localIdForShared(result.id);
            // Save under the shared_* id so the host's localStorage
            // resolves the same name everyone else uses.
            const sharedBundle = { ...bundle, id: sharedLocalId, updatedAt: Date.now() };
            const { Serializer } = await import('./editor/Serializer');
            Serializer.saveToLocalStorage(sharedBundle);
            const TrackData = (await import('./components/Playfield/TrackData')).default;
            TrackData.refreshCustomTracks();
            // Swap the live session over to the shared id without a
            // full track reload — same bundle, just a new id.
            this.state.updateTrack(sharedLocalId);
            // P095 — also update localPlayer.trackName so the host's
            // own filter doesn't drop joiners (whose outbound trackId
            // is the shared_* id). Without this the host's filter
            // compares incoming shared_X vs cached custom_X and drops
            // every car. The dust/effects path is unfiltered which is
            // why the user saw smoke but no car.
            const lp = this.playerManager.getLocalPlayer();
            if (lp) (lp as any).trackName = sharedLocalId;
            return sharedLocalId;
        } catch (err) {
            console.warn('[publishCurrentTrackIfLocal] failed', err);
            return current;
        }
    }

    /**
     * P094 — ensure a foreign trackId is loadable locally. If the
     * joiner doesn't already have the bundle in localStorage AND it
     * looks like a `shared_*` id, fetch from /tracks/:id and save
     * locally before loadTrack. Returns true when the track is ready.
     */
    async ensureTrackAvailableLocally(trackId: string): Promise<boolean> {
        if (!trackId) return false;
        // Built-in: TrackData knows it.
        const TrackData = (await import('./components/Playfield/TrackData')).default;
        if (TrackData.tracks.some((t: any) => t.name === trackId)) return true;
        // Already in localStorage.
        const { Serializer } = await import('./editor/Serializer');
        if (Serializer.loadFromLocalStorage(trackId)) return true;
        // Try fetching as a shared_<serverId> bundle.
        if (trackId.startsWith('shared_')) {
            const serverId = trackId.slice('shared_'.length);
            const { fetchSharedTrack } = await import('./net/TrackSharingClient');
            const bundle = await fetchSharedTrack(serverId);
            if (!bundle) return false;
            const localBundle = { ...bundle, id: trackId, updatedAt: Date.now() };
            Serializer.saveToLocalStorage(localBundle);
            TrackData.refreshCustomTracks();
            return true;
        }
        return false;
    }

    /**
     * P089 — server-authoritative time-of-day. All clients fetch the
     * same `worldStartEpochMs` and `cycleMs` from `/world-clock` at
     * bootstrap, then derive `t` from wall clock locally. Identical
     * sky on every client; reload restores the same time.
     */
    private serverTimeOfDay(): number {
        const wc = this.worldClock;
        if (!wc) return this.timeOfDay;
        const elapsed = Date.now() - wc.worldStartEpochMs;
        return ((elapsed / wc.cycleMs) % 1 + 1) % 1;
    }

    /**
     * E28.6 — restored pose for the loaded trackId, or null when the
     * snapshot's saved pose targets a different track (in which case
     * the start line wins). Also resets the snapshot pose to null
     * after first use so a subsequent in-session track-switch back to
     * the same track doesn't replay a stale teleport.
     */
    private poseForLoadedTrack(trackId: string): { x: number; y: number; angle: number; layer: number } | null {
        const snap = this.sessionSnapshot;
        if (!snap || !snap.lastPose || snap.trackId !== trackId) return null;
        const pose = snap.lastPose;
        snap.lastPose = null;
        return { x: pose.x, y: pose.y, angle: pose.angle, layer: pose.layer };
    }

    private applySpawnTo(player: Player, spawn: { x: number; y: number; angle: number; layer?: number }): void {
        const car = player.car;
        car.position.x = spawn.x;
        car.position.y = spawn.y;
        car.angle = spawn.angle;
        car.velocity.x = 0;
        car.velocity.y = 0;
        if (typeof spawn.layer === 'number' && typeof (car as any).layer !== 'undefined') {
            (car as any).layer = spawn.layer;
        }
    }

    /**
     * E28.6 — assemble the pose snapshot we POST to /session. Returns
     * null when there's no local player or no current track context yet
     * (early frames before setup completes).
     */
    private currentPoseSnapshot(): { trackId: string; carType: string; lastPose: { x: number; y: number; angle: number; layer: number } } | null {
        const lp = this.playerManager.getLocalPlayer();
        if (!lp || !this.session?.trackName) return null;
        const car = lp.car;
        return {
            trackId: this.session.trackName,
            carType: this.session.carType,
            lastPose: {
                x: car.position.x,
                y: car.position.y,
                angle: car.angle,
                layer: typeof (car as any).layer === 'number' ? (car as any).layer : 0,
            },
        };
    }

    /**
     * E28.6 — POSTs the current pose only if it differs from the
     * last successful save (~1px / ~0.01 rad / layer change). Avoids
     * a constant network thrum when the car sits idle on the start
     * line.
     */
    private maybeSavePose(): Promise<void> {
        const snap = this.currentPoseSnapshot();
        if (!snap) return Promise.resolve();
        const prev = this.lastSavedPose;
        const eq = prev
            && prev.trackId === snap.trackId
            && prev.carType === snap.carType
            && prev.layer === snap.lastPose.layer
            && Math.abs(prev.x - snap.lastPose.x) < 1
            && Math.abs(prev.y - snap.lastPose.y) < 1
            && Math.abs(prev.angle - snap.lastPose.angle) < 0.01;
        if (eq) return Promise.resolve();
        const result = this.sessionClient.saveSession({
            trackId: snap.trackId,
            carType: snap.carType,
            lastPose: snap.lastPose,
        });
        this.lastSavedPose = {
            x: snap.lastPose.x,
            y: snap.lastPose.y,
            angle: snap.lastPose.angle,
            layer: snap.lastPose.layer,
            trackId: snap.trackId,
            carType: snap.carType,
        };
        return result;
    }

    /**
     * If the page URL has a ?track=<id> param, fetch that shared track from the
     * server, persist it locally with a `shared_<id>` name, and return that
     * name so setup() can point the session at it. Returns null if no param,
     * the id is malformed, or the fetch fails.
     */
    private async bootstrapSharedTrackFromUrl(): Promise<string | null> {
        try {
            const params = new URLSearchParams(window.location.search);
            const serverId = params.get('track');
            if (!serverId || !isSharedTrackId(serverId)) {
                return null;
            }
            const localName = localIdForShared(serverId);

            // Skip refetch if we already have it locally.
            if (Serializer.loadFromLocalStorage(localName)) {
                TrackData.refreshCustomTracks();
                return localName;
            }

            const bundle = await fetchSharedTrack(serverId);
            if (!bundle) {
                console.warn(`Shared track "${serverId}" could not be fetched; falling back to default.`);
                return null;
            }

            const localBundle = { ...bundle, id: localName, updatedAt: Date.now() };
            Serializer.saveToLocalStorage(localBundle);
            TrackData.refreshCustomTracks();
            return localName;
        } catch (err) {
            console.error('Shared-track bootstrap failed', err);
            return null;
        }
    }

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

        const playerId = this.net.socketId;
        const trackName = this.session.trackName;
        
        const bestPath = this.playerManager.getBestPathFor(trackName, playerId);
        if (!bestPath || bestPath.length < 3) {
            console.warn('No best lap path found or path too short');
            return;
        }


        try {
            const s = EDITOR_TO_WORLD_SCALE;
            const editorPts = bestPath.map(([x, y]) => ({ x: x / s, y: y / s }));

            const K = Math.min(64, Math.max(8, Math.floor(editorPts.length / 8)));
            const anchorNodes = this.sampleToAnchors(editorPts, K);

            if (anchorNodes.length < 3) {
                console.warn('Not enough anchor nodes generated');
                return;
            }

            const first = anchorNodes[0];
            const last = anchorNodes[anchorNodes.length - 1];
            const distance = Math.sqrt(Math.pow(last.x - first.x, 2) + Math.pow(last.y - first.y, 2));
            if (distance > 50) {
                anchorNodes.push({ ...first });
            }

            const bezierNodes = anchorNodes.map((pt, i) => ({
                id: `node_${i}_${Math.random().toString(36).substr(2, 9)}`,
                x: pt.x,
                y: pt.y,
                type: 'smooth' as const,
                widthScale: 1.0
            }));

            const state = new EditorState();
            state.centerPath = bezierNodes;
            state.defaultWidth = 120;
            state.resampleN = 256;
            state.widthProfile = new Array(state.resampleN).fill(1);
            state.applyAutoShrink = true;
            
            state.normalizeToMap(200);
            
            const result = BoundsGenerator.generateBoundsFromInput({
                centerPath: state.centerPath,
                defaultWidth: state.defaultWidth,
                widthProfile: state.widthProfile,
                resampleN: state.resampleN,
                applyAutoShrink: state.applyAutoShrink
            });
            
            state.setDerivedBounds(result.bounds, result.checkpoints || []);
            
            if (result.usedWidthProfile) {
                state.widthProfile = result.usedWidthProfile.slice();
            }
            
            const baseTrackDisplayName = TrackData.getDisplayName(this.session.trackName);
            state.setTrackName(`BestLap ${this.session.playerName} • ${baseTrackDisplayName}`);

            const bundle = state.toBundle();
            Serializer.saveToLocalStorage(bundle);
            TrackData.refreshCustomTracks();

            this.state.updateTrack(bundle.id);
            this.loadTrack(bundle.id);
        } catch (error) {
            console.error('Failed to create track from best lap:', error);
        }
    }

    private sampleToAnchors(points: Array<{x: number, y: number}>, K: number): Array<{x: number, y: number}> {
        if (points.length <= K) {
            return [...points];
        }

        const lengths = [0];
        let totalLength = 0;
        
        for (let i = 1; i < points.length; i++) {
            const dx = points[i].x - points[i-1].x;
            const dy = points[i].y - points[i-1].y;
            const segmentLength = Math.sqrt(dx * dx + dy * dy);
            totalLength += segmentLength;
            lengths.push(totalLength);
        }

        if (totalLength === 0) {
            return points.slice(0, K);
        }

        const anchors: Array<{x: number, y: number}> = [];
        
        for (let i = 0; i < K; i++) {
            const targetLength = (i / K) * totalLength;
            
            let segmentIndex = 0;
            for (let j = 1; j < lengths.length; j++) {
                if (lengths[j] >= targetLength) {
                    segmentIndex = j - 1;
                    break;
                }
            }
            
            if (segmentIndex >= points.length - 1) {
                anchors.push({ ...points[points.length - 1] });
                continue;
            }
            
            const segmentStart = lengths[segmentIndex];
            const segmentEnd = lengths[segmentIndex + 1];
            const segmentLength = segmentEnd - segmentStart;
            
            if (segmentLength === 0) {
                anchors.push({ ...points[segmentIndex] });
                continue;
            }
            
            const t = (targetLength - segmentStart) / segmentLength;
            const p1 = points[segmentIndex];
            const p2 = points[segmentIndex + 1];
            
            anchors.push({
                x: p1.x + t * (p2.x - p1.x),
                y: p1.y + t * (p2.y - p1.y)
            });
        }

        return anchors;
    }


    private setTrackScore(score: Score) {
        this.playerManager.setTrackScore(score);
    }
}

export default Game;
