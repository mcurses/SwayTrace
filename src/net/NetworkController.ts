import * as protobuf from "protobufjs";
import Player, { TrailStamp } from "../components/Player/Player";
import Score from "../components/Score/Score";
import ServerConnection from "../components/ServerConnection/ServerConnection";
import { Snapshot } from "./SnapshotBuffer";
import { ParticleSystem } from "../particles/ParticleSystem";
import { TrailEmitter } from "../trails/TrailEmitter";
import { SparkEmitter, SparkBurst } from "../particles/SparkEmitter";
import { SmokeEmitter } from "../particles/SmokeEmitter";
import type { SparkStageConfig } from "../particles/SparkConfig";
import type { SmokeStageConfig } from "../particles/SmokeConfig";
import { buildDefaultStageRegistry } from "../stages/presets/defaultStages";
import { StageRegistry } from "../stages/StageRegistry";
import ServerTimeSync from "./ServerTimeSync";
import SequenceGate from "./SequenceGate";
import ServerMessageDecoder from "./ServerMessageDecoder";
import { translatePlayerState } from "./ServerMessageTranslator";

// Render remote players slightly in the past so interpolation has future snapshots available.
export const REMOTE_INTERPOLATION_DELAY_MS = 100;

export interface NetworkControllerCallbacks {
    onRemoteUpdate: (id: string, snapshot: Snapshot | null, stamps: TrailStamp[]) => void;
    onRemove: (id: string) => void;
    onDisconnect?: () => void;
    onError?: (error: unknown) => void;
}

/**
 * NetworkController owns the network lifecycle and the protocol-level
 * concerns (protobuf encoding/decoding, time sync, sequence gating, message
 * translation). The transport — open/close/send/recv raw bytes — lives in
 * the slim ServerConnection one layer down.
 *
 * Visual-effects ownership (StageRegistry + Trail/Spark/Smoke emitters)
 * still lives here in E02 story 2.2. Story 2.3 extracts it into a
 * VisualEffectsController so changing visual thresholds doesn't require
 * touching network code.
 */
export class NetworkController {
    private readonly transport: ServerConnection;
    private readonly callbacks: NetworkControllerCallbacks;
    private readonly timeSync = new ServerTimeSync();
    private readonly sequenceGate = new SequenceGate();

    private CarState: any = null;
    private PlayerState: any = null;
    private ScoreState: any = null;
    private TrailStamp: any = null;
    private SparkBurst: any = null;
    private messageDecoder: ServerMessageDecoder | null = null;

    private particleSystem: ParticleSystem | null = null;
    private stageRegistry!: StageRegistry;
    private trailEmitter!: TrailEmitter;
    private sparkEmitter!: SparkEmitter;
    private smokeEmitter!: SmokeEmitter;
    private sparkStages!: SparkStageConfig[];
    private smokeStages!: SmokeStageConfig[];

    private pendingTrailStamps: TrailStamp[] = [];
    private pendingSparkBursts: SparkBurst[] = [];
    private pendingSmokeBursts: SparkBurst[] = [];
    private lastAngle: number = 0;
    private lastAngleTime: number = 0;

    constructor(callbacks: NetworkControllerCallbacks) {
        this.callbacks = callbacks;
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

        this.initStages();
        this.loadProtobuf();
    }

    async start(): Promise<void> {
        return this.transport.connect();
    }

    stop(): void {
        // E04 will add explicit close + reconnect; today it's tied to ServerConnection's WebSocket lifecycle.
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

    setParticleSystem(particleSystem: ParticleSystem): void {
        this.particleSystem = particleSystem;
    }

    get connected(): boolean {
        return this.transport.connected;
    }

    get socketId(): string {
        return this.transport.socketId;
    }

    private initStages(): void {
        this.stageRegistry = buildDefaultStageRegistry();
        this.trailEmitter = new TrailEmitter(this.stageRegistry.getTrailStages());
        this.sparkStages = this.stageRegistry.getSparkStages();
        this.sparkEmitter = new SparkEmitter(this.sparkStages);
        this.smokeStages = this.stageRegistry.getSmokeStages();
        this.smokeEmitter = new SmokeEmitter(this.smokeStages);
    }

    private loadProtobuf(): void {
        protobuf.load("assets/player.proto", (err: any, root: any) => {
            if (err) {
                throw err;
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

        if (this.particleSystem && bursts.length > 0) {
            const stageResolver = this.makeStageResolver();
            const playerForColor = {
                score: {
                    frameScore: snapshot.score.frameScore,
                    driftScore: snapshot.score.driftScore,
                    highScore: snapshot.score.highScore,
                },
            };
            for (const burst of bursts) {
                this.particleSystem.spawnFromBurst(burst, stageResolver, playerForColor, playerState.id);
            }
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

        const newStamps = this.trailEmitter.getStamps(nowMs, player);
        this.pendingTrailStamps.push(...newStamps);
        const stampsToSend = this.pendingTrailStamps.splice(0, 5);

        const newSparkBursts = this.sparkEmitter.getBursts(nowMs, player);
        this.pendingSparkBursts.push(...newSparkBursts);
        const newSmokeBursts = this.smokeEmitter.getBursts(nowMs, player);
        this.pendingSmokeBursts.push(...newSmokeBursts);

        const sparkBurstsToSend = this.pendingSparkBursts.splice(0, 2);
        const smokeBurstsToSend = this.pendingSmokeBursts.splice(0, 2);
        const burstsToSend = [...sparkBurstsToSend, ...smokeBurstsToSend];

        if (this.particleSystem && burstsToSend.length) {
            const stageResolver = this.makeStageResolver();
            for (const burst of burstsToSend) {
                this.particleSystem.spawnFromBurst(burst, stageResolver, player, player.id);
            }
        }

        const score = player.score ? player.score : new Score();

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
        };

        const message = this.PlayerState.create(playerState);
        return this.PlayerState.encode(message).finish();
    }

    private makeStageResolver(): (stageId: string) => SparkStageConfig | SmokeStageConfig | null {
        return (stageId: string) =>
            this.sparkStages.find((s) => s.id === stageId) ||
            this.smokeStages.find((s) => s.id === stageId) ||
            null;
    }
}
