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

// Render remote players slightly in the past so interpolation has future snapshots available.
export const REMOTE_INTERPOLATION_DELAY_MS = 100;

const MAX_STAMPS_PER_SEND = 5;
const MAX_BURSTS_PER_KIND_PER_SEND = 2;

export interface NetworkControllerCallbacks {
    onRemoteUpdate: (id: string, snapshot: Snapshot | null, stamps: TrailStamp[]) => void;
    onRemove: (id: string) => void;
    onDisconnect?: () => void;
    onError?: (error: unknown) => void;
    // E21.5 — server broadcasts the authoritative collectibles list on
    // every PlayerState (sender-agnostic). Clients reconcile their local
    // CollectibleController.
    onCollectiblesSnapshot?: (items: { id: string; seed: number }[]) => void;
    // E21.5 — server attaches pickup-burst events so all clients render
    // the burst at the orb's last XY, not just the picker.
    // P068 — vx/vy carry the picker's velocity for momentum inheritance.
    onCollectibleBursts?: (bursts: { x: number; y: number; vx: number; vy: number }[]) => void;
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

    constructor(callbacks: NetworkControllerCallbacks, effects: VisualEffectsController) {
        this.callbacks = callbacks;
        this.effects = effects;
        this.transport = new ServerConnection({
            onOpen: () => { /* handled by start() resolving */ },
            onClose: () => {
                this.sequenceGate.reset();
                this.timeSync.reset();
                this.callbacks.onDisconnect?.();
            },
            onMessage: (buffer) => this.handleIncoming(buffer),
            onError: (error) => this.callbacks.onError?.(error),
        });

        this.loadProtobuf();
    }

    async start(): Promise<void> {
        return this.transport.connect();
    }

    stop(): void {
        // E04 will add explicit close + reconnect.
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
            this.messageDecoder = new ServerMessageDecoder(this.PlayerState);
        });
    }

    private handleIncoming(buffer: ArrayBuffer): void {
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

        const { snapshot, trailStamps, bursts } = translatePlayerState(playerState);

        this.effects.applyRemoteBursts(bursts, { score: snapshot.score }, playerState.id);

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

        this.callbacks.onRemoteUpdate(playerState.id, snapshot, trailStamps);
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
        };

        const message = this.PlayerState.create(playerState);
        return this.PlayerState.encode(message).finish();
    }
}
