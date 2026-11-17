import * as protobuf from "protobufjs";
import Player, { TrailStamp } from "../components/Player/Player";
import Score from "../components/Score/Score";
import ServerConnection from "../components/ServerConnection/ServerConnection";
import { Snapshot } from "./SnapshotBuffer";
import { SparkBurst } from "../particles/SparkEmitter";
import { VisualEffectsController } from "../render/VisualEffectsController";
import ServerTimeSync from "./ServerTimeSync";
import SequenceGate from "./SequenceGate";
import ServerMessageDecoder from "./ServerMessageDecoder";
import { translatePlayerState } from "./ServerMessageTranslator";
import { parseRoomEventText, parseRaceEventText, RoomEventMessage, RaceEventMessage } from "./RoomEventMessage";
import { AdaptiveInterpDelay } from "./AdaptiveInterpDelay";

// E52.4 — the render path uses the ADAPTIVE delay now
// (getInterpolationDelayMs). This constant remains as the default/
// fallback and as the fixed lag for remote TRAIL stamps (WorldRenderer)
// — stamps are persistent marks, a small delay mismatch is invisible.
export const REMOTE_INTERPOLATION_DELAY_MS = 100;

const MAX_STAMPS_PER_SEND = 5;
const MAX_BURSTS_PER_KIND_PER_SEND = 2;

export interface RemoteMeta {
    trackId: string;
    carType: string;
    boosting: boolean;
    boostMsRemaining: number;
    /** P094 — sender's current room id; '' or own sessionId when in temp. */
    roomId: string;
}

export interface NetworkControllerCallbacks {
    onRemoteUpdate: (id: string, snapshot: Snapshot | null, stamps: TrailStamp[], meta?: RemoteMeta) => void;
    onRemove: (id: string) => void;
    /** E61.3 — the socket is open (first connect, also when it only succeeds after retries). */
    onConnected?: () => void;
    onDisconnect?: () => void;
    onError?: (error: unknown) => void;
    // E52.2 — reconnect lifecycle (UI indicator + probes).
    onReconnecting?: (attempt: number, delayMs: number) => void;
    onReconnected?: () => void;
    // E52.3 — server-pushed room events (track change, member join/leave,
    // host change, room closed).
    onRoomEvent?: (evt: RoomEventMessage) => void;
    // E53.2 — server-pushed race lifecycle snapshots.
    onRaceEvent?: (evt: RaceEventMessage) => void;
    // E21.5 — server broadcasts the authoritative collectibles list on
    // every PlayerState (sender-agnostic). Clients reconcile their local
    // CollectibleController.
    onCollectiblesSnapshot?: (items: { id: string; seed: number }[]) => void;
    // E21.5 — server attaches pickup-burst events so all clients render
    // the burst at the orb's last XY, not just the picker.
    // P068 — vx/vy carry the picker's velocity for momentum inheritance.
    onCollectibleBursts?: (bursts: { x: number; y: number; vx: number; vy: number }[]) => void;
    // E29.3 — server attaches any lap-finish events the senders queued
    // this tick. Receivers filter by trackId before showing a toast.
    onRemoteLapFinishes?: (events: import('./ServerMessageTranslator').LapFinishEvent[]) => void;
}

/**
 * NetworkController owns the network lifecycle and protocol-level concerns
 * (protobuf, time sync, sequence gating, message translation, send-side
 * rate limiting). The transport layer is ServerConnection; the visual-
 * effects layer is VisualEffectsController. This class is the only seam
 * between those two and Game.
 */
export class NetworkController {
    private readonly transport: ServerConnection;
    private readonly callbacks: NetworkControllerCallbacks;
    private readonly effects: VisualEffectsController;
    private readonly timeSync = new ServerTimeSync();
    private readonly sequenceGate = new SequenceGate();

    private CarState: any = null;
    private PlayerState: any = null;
    private ScoreState: any = null;
    private TrailStamp: any = null;
    private SparkBurst: any = null;
    private LapFinish: any = null;
    private messageDecoder: ServerMessageDecoder | null = null;

    private pendingTrailStamps: TrailStamp[] = [];
    private pendingSparkBursts: SparkBurst[] = [];
    private pendingSmokeBursts: SparkBurst[] = [];
    private lastAngle: number = 0;
    private lastAngleTime: number = 0;
    // E21.5 — one pending pickup request attached to the next outbound
    // PlayerState. v1 assumes at most one pickup per network tick, which
    // matches the per-physics-step "fires at most one pickup" guard.
    // P068 — vx/vy carry the picker's velocity so the server-broadcast
    // burst event inherits momentum on every client.
    private pendingPickup: { id: string; x: number; y: number; vx: number; vy: number } | null = null;
    // E29 — context the client knows about itself; attached to every
    // outbound PlayerState so remotes can filter by trackId, render the
    // right car sprite, and surface lap-finish toasts.
    private contextTrackId: string = '';
    private contextCarType: string = '';
    private contextRoomId: string = '';
    private pendingLapFinishes: Array<{
        playerId: string; playerName: string; trackId: string;
        lapMs: number; lapNumber: number; finishServerMs: number;
    }> = [];
    private boostActiveUntilMs: number = 0;
    // E52.1 — effect-parity diagnostics: bursts received from OTHER
    // players (own echo excluded). Probe 34 asserts this moves when a
    // peer emits.
    private remoteBurstsReceived: number = 0;
    // E52.3 — count of parsed room-event pushes (diag).
    private roomEventsReceived: number = 0;
    // E52.4 — adaptive interpolation delay fed by per-sender snapshot
    // ARRIVAL gaps (receiver clock — captures cadence + delivery jitter;
    // sender-clock gaps are blind to jitter).
    private readonly interpDelay = new AdaptiveInterpDelay();
    private lastSnapshotArrivalMsBySender: Map<string, number> = new Map();
    // E52.4 — probe hook: artificial incoming jitter (0 = off).
    private jitterSimMaxMs: number = 0;

    constructor(callbacks: NetworkControllerCallbacks, effects: VisualEffectsController) {
        this.callbacks = callbacks;
        this.effects = effects;
        this.transport = new ServerConnection({
            onOpen: () => this.callbacks.onConnected?.(),
            onClose: () => {
                this.sequenceGate.reset();
                this.timeSync.reset();
                this.lastSnapshotArrivalMsBySender.clear();
                this.callbacks.onDisconnect?.();
            },
            onMessage: (buffer) => this.handleIncoming(buffer),
            onTextMessage: (text) => {
                const evt = parseRoomEventText(text);
                if (evt) {
                    this.roomEventsReceived++;
                    this.callbacks.onRoomEvent?.(evt);
                    return;
                }
                const race = parseRaceEventText(text);
                if (race) {
                    this.callbacks.onRaceEvent?.(race);
                }
            },
            onError: (error) => this.callbacks.onError?.(error),
            onReconnecting: (attempt, delayMs) => this.callbacks.onReconnecting?.(attempt, delayMs),
            onReconnected: () => {
                // Server assigns a fresh per-connection seq counter — the
                // gate was already reset in onClose; nothing else to
                // re-announce (context rides on every PlayerState).
                this.callbacks.onReconnected?.();
            },
        });

        this.loadProtobuf();
    }

    async start(): Promise<void> {
        return this.transport.connect();
    }

    stop(): void {
        this.transport.dispose();
    }

    /** E52.2 — probe hook: simulate a network drop (reconnect path runs). */
    forceDropConnection(): void {
        this.transport.forceDrop();
    }

    /**
     * E21.5 — queue a pickup request to be attached to the next
     * outbound PlayerState. Server arbitrates; if a remote client picked
     * the same id first the request is a no-op there. The local client
     * still gets its boost immediately (handled in Game), and reconciles
     * the orb removal via the next broadcast.
     */
    queueCollectiblePickup(id: string, x: number, y: number, vx: number = 0, vy: number = 0): void {
        this.pendingPickup = { id, x, y, vx, vy };
    }

    /**
     * E29.1 / E29.2 — local context for the next outbound PlayerState.
     * Trivially cheap to set every frame; the proto is just two strings.
     */
    setContext(trackId: string, carType: string, roomId: string = ''): void {
        this.contextTrackId = trackId;
        this.contextCarType = carType;
        this.contextRoomId = roomId;
    }

    /**
     * E29.3 — queue a lap-finish event for the next broadcast. Server
     * mirrors the collectibleBursts pattern: accumulates per tick,
     * attaches to outbound messages, clients filter by trackId.
     */
    queueLapFinish(event: {
        playerId: string; playerName: string; trackId: string;
        lapMs: number; lapNumber: number;
    }): void {
        this.pendingLapFinishes.push({
            ...event,
            finishServerMs: 0, // server stamps on receive (Date.now)
        });
    }

    /**
     * E29.4 — flag the local boost-from-pickup so the next broadcast
     * carries `boosting=true` for the visible flash duration.
     */
    triggerBoostFlash(durationMs: number = 800): void {
        const now = Date.now();
        this.boostActiveUntilMs = Math.max(this.boostActiveUntilMs, now + durationMs);
    }

    sendInput(player: Player): void {
        if (!this.transport.connected || !this.PlayerState) {
            return;
        }

        const nowMs = Date.now();
        const buffer = this.encodePlayerState(player, nowMs);
        if (buffer) {
            this.transport.sendBytes(buffer);
        }
    }

    getServerTime(): number {
        return this.timeSync.now();
    }

    /** E52.1 — effect-parity counter for probes/diag. */
    getRemoteBurstsReceived(): number {
        return this.remoteBurstsReceived;
    }

    /** E52.3 — parsed room-event push counter for probes/diag. */
    getRoomEventsReceived(): number {
        return this.roomEventsReceived;
    }

    /** E52.4 — current adaptive interpolation delay (GameLoopDriver reads per frame). */
    getInterpolationDelayMs(): number {
        return this.interpDelay.currentDelayMs();
    }

    /** E52.4 — cadence + delay diag view. */
    getInterpDelayDebug(): { gapCount: number; p90GapMs: number | null; delayMs: number } {
        return this.interpDelay.debugSnapshot();
    }

    /** E52.4 — probe hook: artificial incoming jitter (0 = off). */
    setSnapshotJitterSim(maxMs: number): void {
        this.jitterSimMaxMs = Math.max(0, maxMs);
    }

    /**
     * E52.1 — testability hook: queue a synthetic spark burst into the
     * outbound buffer, exactly as if the local SparkEmitter produced it.
     * Lets probe 34 assert effect parity without scripting a physical
     * drift. Not called by gameplay code.
     */
    queueTestSparkBurst(x: number, y: number): void {
        this.pendingSparkBursts.push({
            x, y, dirAngle: 0, slip: 1, count: 8, ttlMs: 400,
            stageId: 'stage1', seed: 42, tMs: Date.now(),
            progress: 0, targetTag: '',
        });
    }

    get connected(): boolean {
        return this.transport.connected;
    }

    get socketId(): string {
        return this.transport.socketId;
    }

    private loadProtobuf(): void {
        // FIRE-AND-FORGET on purpose: protobuf load is async, but
        // handleIncoming guards against `messageDecoder == null` (sees
        // first messages as no-ops until the load settles, then catches
        // up on the next tick). Audit flagged the race; addressed by
        // the early-return guard in handleIncoming until the multiplayer
        // polish epic gives us a proper async-init lifecycle.
        protobuf.load("assets/player.proto", (err: any, root: any) => {
            if (err) {
                console.error("Failed to load player.proto — multiplayer disabled", err);
                return;
            }
            this.CarState = root.lookupType("CarState");
            this.PlayerState = root.lookupType("PlayerState");
            this.ScoreState = root.lookupType("ScoreState");
            this.TrailStamp = root.lookupType("TrailStamp");
            this.SparkBurst = root.lookupType("SparkBurst");
            this.LapFinish = root.lookupType("LapFinish");
            this.messageDecoder = new ServerMessageDecoder(this.PlayerState);
        });
    }

    private handleIncoming(buffer: ArrayBuffer): void {
        // E52.4 — probe hook: simulate network jitter with a random
        // per-message delay. Random delays occasionally reorder frames
        // (the sequence gate then drops them) — the realistic failure
        // mode we're hardening against.
        if (this.jitterSimMaxMs > 0) {
            setTimeout(() => this.processIncoming(buffer), Math.random() * this.jitterSimMaxMs);
            return;
        }
        this.processIncoming(buffer);
    }

    private processIncoming(buffer: ArrayBuffer): void {
        if (!this.messageDecoder) {
            return;
        }

        const playerState = this.messageDecoder.decode(buffer);

        if (!this.sequenceGate.shouldAccept(playerState.id, playerState.seq)) {
            return;
        }

        if (playerState.tServerMs) {
            this.timeSync.sample(playerState.tServerMs);
        }

        const translated = translatePlayerState(playerState);
        const { snapshot, trailStamps, bursts, trackId, carType, lapFinishes, boosting, boostMsRemaining } = translated;

        // E52.4 — feed the adaptive delay with per-sender ARRIVAL gaps
        // (remote senders only; the own echo isn't interpolated).
        if (playerState.id !== this.transport.socketId) {
            const nowMs = Date.now();
            const last = this.lastSnapshotArrivalMsBySender.get(playerState.id);
            if (last !== undefined) this.interpDelay.recordGap(nowMs - last);
            this.lastSnapshotArrivalMsBySender.set(playerState.id, nowMs);
        }
        const remoteRoomId = typeof (playerState as any).roomId === 'string' ? (playerState as any).roomId : '';

        this.effects.applyRemoteBursts(bursts, { score: snapshot.score }, playerState.id);
        if (playerState.id !== this.transport.socketId) {
            this.remoteBurstsReceived += bursts.length;
        }

        // E29.3 — surface remote lap-finish events. Game filters by
        // local trackId before showing a toast.
        if (lapFinishes.length > 0) {
            this.callbacks.onRemoteLapFinishes?.(lapFinishes);
        }

        // E21.5 — surface the server's authoritative collectibles list +
        // burst events to Game (via callbacks). Every PlayerState
        // broadcast carries the full snapshot; the dispatch is idempotent
        // so receiving from each player per frame is fine.
        if (playerState.collectibles && playerState.collectibles.length > 0) {
            this.callbacks.onCollectiblesSnapshot?.(
                playerState.collectibles.map((c: { id: string; seed: number }) => ({
                    id: c.id, seed: c.seed,
                })),
            );
        }
        if (playerState.collectibleBursts && playerState.collectibleBursts.length > 0) {
            this.callbacks.onCollectibleBursts?.(
                playerState.collectibleBursts.map((b: { x: number; y: number; vx?: number; vy?: number }) => ({
                    x: b.x, y: b.y, vx: b.vx ?? 0, vy: b.vy ?? 0,
                })),
            );
        }

        this.callbacks.onRemoteUpdate(playerState.id, snapshot, trailStamps, {
            trackId, carType, boosting, boostMsRemaining, roomId: remoteRoomId,
        });
    }

    private encodePlayerState(player: Player, nowMs: number): Uint8Array | null {
        const currentPos = player.car.getPos();
        const currentAngle = player.car.getAngle();
        const currentDrifting = player.car.isDrifting;

        const vx = player.car.velocity.x;
        const vy = player.car.velocity.y;

        let angVel = 0;
        if (this.lastAngleTime > 0) {
            const angleDt = (nowMs - this.lastAngleTime) / 1000;
            if (angleDt > 0) {
                let angleDiff = currentAngle - this.lastAngle;
                while (angleDiff > Math.PI) angleDiff -= 2 * Math.PI;
                while (angleDiff < -Math.PI) angleDiff += 2 * Math.PI;
                angVel = angleDiff / angleDt;
            }
        }
        this.lastAngle = currentAngle;
        this.lastAngleTime = nowMs;

        const sampled = this.effects.sampleLocal(nowMs, player);
        this.pendingTrailStamps.push(...sampled.stamps);
        this.pendingSparkBursts.push(...sampled.sparkBursts);
        this.pendingSmokeBursts.push(...sampled.smokeBursts);

        const stampsToSend = this.pendingTrailStamps.splice(0, MAX_STAMPS_PER_SEND);
        const sparkBurstsToSend = this.pendingSparkBursts.splice(0, MAX_BURSTS_PER_KIND_PER_SEND);
        const smokeBurstsToSend = this.pendingSmokeBursts.splice(0, MAX_BURSTS_PER_KIND_PER_SEND);
        const burstsToSend = [...sparkBurstsToSend, ...smokeBurstsToSend];

        this.effects.applyLocalBursts(burstsToSend, player);

        const score = player.score ? player.score : new Score();

        // E21.5 — drain the pending pickup (if any) into the outbound
        // message. The server processes it before stamping + broadcast.
        const pickup = this.pendingPickup;
        this.pendingPickup = null;

        const lapFinishes = this.pendingLapFinishes.splice(0);
        const boosting = nowMs < this.boostActiveUntilMs;
        const boostMsRemaining = boosting ? this.boostActiveUntilMs - nowMs : 0;

        const playerState = {
            id: player.id,
            name: player.name,
            car: this.CarState.create({
                position: currentPos,
                drifting: currentDrifting,
                angle: currentAngle,
                vx,
                vy,
                angVel,
            }),
            score: this.ScoreState.create({
                frameScore: score.frameScore,
                driftScore: score.driftScore,
                highScore: score.highScore,
            }),
            stamps: stampsToSend.map((stamp) => this.TrailStamp.create(stamp)),
            bursts: burstsToSend.map((burst) => this.SparkBurst.create({
                ...burst,
                progress: burst.progress,
                targetTag: burst.targetTag,
            })),
            tMs: nowMs,
            collectiblePickupId: pickup?.id ?? '',
            collectiblePickupX: pickup?.x ?? 0,
            collectiblePickupY: pickup?.y ?? 0,
            collectiblePickupVx: pickup?.vx ?? 0,
            collectiblePickupVy: pickup?.vy ?? 0,
            // E29 — multiplayer context fields.
            trackId: this.contextTrackId,
            carType: this.contextCarType,
            roomId: this.contextRoomId || player.id,
            lapFinishes: lapFinishes.map((lf) => this.LapFinish.create(lf)),
            boosting,
            boostMsRemaining,
        };

        const message = this.PlayerState.create(playerState);
        return this.PlayerState.encode(message).finish();
    }
}
