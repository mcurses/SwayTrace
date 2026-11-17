/**
 * E36.4 — session pose persistence — extracted from Game.ts.
 *
 * Owns the session bootstrap snapshot + the last-saved pose memo, and
 * exposes the small set of methods Game needs:
 *   - poseForLoadedTrack: restore-on-load (one-shot per snapshot)
 *   - currentPoseSnapshot / maybeSavePose: change-gated POST to
 *     /session so an idle car doesn't thrash the network
 *
 * The manager doesn't know about Game — it takes lazy accessors for
 * the local player + session info, so the lifecycle (player may be
 * null in early frames, session updates over time) stays correct
 * without copying state.
 */
import type Player from '../components/Player/Player';
import type { SessionClient, SessionSnapshot } from '../net/SessionClient';

interface PoseAccessors {
    getLocalPlayer: () => Player | null;
    getTrackId: () => string | undefined;
    getCarType: () => string;
}

interface SavedPose {
    x: number;
    y: number;
    angle: number;
    layer: number;
    trackId: string;
    carType: string;
}

export interface PoseSnapshot {
    trackId: string;
    carType: string;
    lastPose: { x: number; y: number; angle: number; layer: number };
}

export class SessionPoseManager {
    private snapshot: SessionSnapshot | null = null;
    private lastSavedPose: SavedPose | null = null;

    constructor(
        private sessionClient: SessionClient,
        private accessors: PoseAccessors,
    ) {}

    setSnapshot(snap: SessionSnapshot | null): void {
        this.snapshot = snap;
    }

    getSnapshot(): SessionSnapshot | null {
        return this.snapshot;
    }

    /**
     * E28.6 — restored pose for the loaded trackId, or null when the
     * snapshot's saved pose targets a different track (in which case
     * the start line wins). One-shot: resets `lastPose` to null after
     * use so a subsequent in-session reload doesn't replay a stale
     * teleport.
     */
    poseForLoadedTrack(trackId: string): { x: number; y: number; angle: number; layer: number } | null {
        const snap = this.snapshot;
        if (!snap || !snap.lastPose || snap.trackId !== trackId) return null;
        const pose = snap.lastPose;
        snap.lastPose = null;
        return { x: pose.x, y: pose.y, angle: pose.angle, layer: pose.layer };
    }

    currentPoseSnapshot(): PoseSnapshot | null {
        const lp = this.accessors.getLocalPlayer();
        const trackId = this.accessors.getTrackId();
        if (!lp || !trackId) return null;
        const car = lp.car;
        return {
            trackId,
            carType: this.accessors.getCarType(),
            lastPose: {
                x: car.position.x,
                y: car.position.y,
                angle: car.angle,
                layer: typeof (car as { layer?: number }).layer === 'number' ? (car as { layer: number }).layer : 0,
            },
        };
    }

    /**
     * E28.6 — POSTs the current pose only if it differs from the last
     * successful save (~1px / ~0.01 rad / layer change). Avoids a
     * constant network thrum when the car sits idle on the start line.
     */
    maybeSavePose(): Promise<void> {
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
}

/**
 * Pure spawn application — not stateful enough to need the manager
 * but lives here so the pose/spawn helpers cluster.
 */
export function applySpawnTo(player: Player, spawn: { x: number; y: number; angle: number; layer?: number }): void {
    const car = player.car;
    car.position.x = spawn.x;
    car.position.y = spawn.y;
    car.angle = spawn.angle;
    car.velocity.x = 0;
    car.velocity.y = 0;
    if (typeof spawn.layer === 'number' && typeof (car as { layer?: number }).layer !== 'undefined') {
        (car as { layer: number }).layer = spawn.layer;
    }
    // A spawn always puts the car on the ground of its layer: a car that
    // was mid-jump or mid-ramp when the track changed must not keep its
    // height or its in-between render scale.
    const c = car as { layer?: number; renderLayer?: number; z?: number; vz?: number };
    if (typeof c.z === 'number') c.z = 0;
    if (typeof c.vz === 'number') c.vz = 0;
    if (typeof c.renderLayer === 'number' && typeof c.layer === 'number') c.renderLayer = c.layer;
}

type StartLine = { a: { x: number; y: number }; b: { x: number; y: number } };

/**
 * Spawn pose on a track's start line: the middle of the first checkpoint,
 * facing across it towards the next checkpoint. Null when the track has no
 * checkpoints. Shared by the track-load spawn and the race-countdown respawn.
 */
export function startLineSpawn(checkpoints: readonly StartLine[] | null | undefined): { x: number; y: number; angle: number } | null {
    const start = checkpoints?.[0];
    if (!start) return null;
    const x = (start.a.x + start.b.x) / 2;
    const y = (start.a.y + start.b.y) / 2;
    let angle = Math.atan2(start.b.y - start.a.y, start.b.x - start.a.x) + Math.PI / 2;
    const next = checkpoints && checkpoints.length > 1 ? checkpoints[1] : null;
    if (next) {
        const toNextX = (next.a.x + next.b.x) / 2 - x;
        const toNextY = (next.a.y + next.b.y) / 2 - y;
        if (Math.cos(angle) * toNextX + Math.sin(angle) * toNextY < 0) angle += Math.PI;
    }
    return { x, y, angle };
}
