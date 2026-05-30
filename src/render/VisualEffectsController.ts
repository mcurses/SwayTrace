import Player, { TrailStamp } from "../components/Player/Player";
import { ParticleSystem } from "../particles/ParticleSystem";
import { TrailEmitter } from "../trails/TrailEmitter";
import { SparkEmitter, SparkBurst } from "../particles/SparkEmitter";
import { SmokeEmitter } from "../particles/SmokeEmitter";
import type { SparkStageConfig } from "../particles/SparkConfig";
import type { SmokeStageConfig } from "../particles/SmokeConfig";
import { buildDefaultStageRegistry } from "../stages/presets/defaultStages";
import { StageRegistry } from "../stages/StageRegistry";

export interface RemotePlayerColorView {
    score: {
        frameScore: number;
        driftScore: number;
        highScore: number;
    };
}

/**
 * Owns the visual-effects pipeline: StageRegistry, trail/spark/smoke
 * emitters, and the stageId → stage-config lookup. NetworkController
 * borrows two narrow APIs: sampleLocal() to harvest local-player effects
 * for the outgoing message, and applyRemoteBursts() to render received
 * bursts immediately.
 *
 * This is the destination for the stage registry that used to live inside
 * ServerConnection — moved here so changing visual thresholds doesn't
 * mean touching network code.
 */
export class VisualEffectsController {
    private particleSystem: ParticleSystem | null = null;
    private readonly stageRegistry: StageRegistry;
    private readonly trailEmitter: TrailEmitter;
    private readonly sparkEmitter: SparkEmitter;
    private readonly smokeEmitter: SmokeEmitter;
    private readonly sparkStages: SparkStageConfig[];
    private readonly smokeStages: SmokeStageConfig[];

    constructor() {
        this.stageRegistry = buildDefaultStageRegistry();
        this.trailEmitter = new TrailEmitter(this.stageRegistry.getTrailStages());
        this.sparkStages = this.stageRegistry.getSparkStages();
        this.sparkEmitter = new SparkEmitter(this.sparkStages);
        this.smokeStages = this.stageRegistry.getSmokeStages();
        this.smokeEmitter = new SmokeEmitter(this.smokeStages);
    }

    setParticleSystem(particleSystem: ParticleSystem): void {
        this.particleSystem = particleSystem;
    }

    /**
     * E22.1 — install a layer override for trail emits. The TrailEmitter
     * calls the resolver per stamp; if it returns a non-null layer, the
     * stamp's `layer` field is replaced. Game wires this to
     * `LayerTransitionController.loLayerForPoint` so ramp-mid stamps
     * land on the ramp's lo layer canvas (= single source for the
     * WebGL warp pass in E22.3).
     */
    setTrailLayerResolver(fn: ((x: number, y: number) => number | null) | null): void {
        this.trailEmitter.setLayerResolver(fn);
    }

    /**
     * Sample every emitter for the local player at this tick. NetworkController
     * is responsible for buffering and rate-limiting what actually goes out.
     */
    sampleLocal(nowMs: number, player: Player): {
        stamps: TrailStamp[];
        sparkBursts: SparkBurst[];
        smokeBursts: SparkBurst[];
    } {
        return {
            stamps: this.trailEmitter.getStamps(nowMs, player),
            sparkBursts: this.sparkEmitter.getBursts(nowMs, player),
            smokeBursts: this.smokeEmitter.getBursts(nowMs, player),
        };
    }

    /**
     * Echo the local player's own outgoing bursts immediately so they don't
     * wait for the server round-trip. NetworkController calls this after it
     * picks which bursts will actually be sent.
     */
    applyLocalBursts(bursts: SparkBurst[], player: Player): void {
        if (!this.particleSystem || bursts.length === 0) {
            return;
        }
        const stageResolver = this.makeStageResolver();
        for (const burst of bursts) {
            this.particleSystem.spawnFromBurst(burst, stageResolver, player, player.id);
        }
    }

    /**
     * Render bursts that arrived from a remote player (or our own echo via
     * the server).
     */
    applyRemoteBursts(bursts: SparkBurst[], playerColor: RemotePlayerColorView, playerId: string): void {
        if (!this.particleSystem || bursts.length === 0) {
            return;
        }
        const stageResolver = this.makeStageResolver();
        for (const burst of bursts) {
            this.particleSystem.spawnFromBurst(burst, stageResolver, playerColor, playerId);
        }
    }

    private makeStageResolver(): (stageId: string) => SparkStageConfig | SmokeStageConfig | null {
        return (stageId: string) =>
            this.sparkStages.find((s) => s.id === stageId) ||
            this.smokeStages.find((s) => s.id === stageId) ||
            null;
    }
}
