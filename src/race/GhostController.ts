import { buildReplay, GhostFrame, GhostReplay, projectLapTime } from './GhostReplay';

/**
 * E23.2 — Lifecycle owner for the best-lap ghost.
 *
 * Stays out of the runtime tick. Caller (Game) invokes `sample(lapClockMs)`
 * each frame; the controller returns the current ghost position +
 * heading, or null when the ghost should not draw (disabled, no PB
 * stored for this track, pre-lap, or post-finish).
 *
 * Lap-clock comes from `LapCounter.state.currentLapStartMs` so the
 * ghost auto-restarts at every start-line crossing (user 2026-05-30).
 * No explicit reset; the lap clock advances on each crossing and we
 * sample fresh. The vanish-on-finish behaviour is also implicit:
 * GhostReplay.sample returns null when t > totalMs.
 *
 * Replay handle is rebuilt only when the saved PB changes — cheap
 * since `getBestFor` is one localStorage read.
 */

export interface GhostControllerDeps {
    playerManager: {
        getBestPathFor(trackName: string, playerId: string): [number, number][] | null;
        getBestFor(trackName: string, playerId: string): number | null;
    };
}

export class GhostController {
    private enabled = true;
    private trackName: string;
    private readonly playerId: string;
    private readonly deps: GhostControllerDeps;
    private replay: GhostReplay | null = null;
    private lastBuiltMs: number | null = null;
    private cachedPath: [number, number][] | null = null;

    constructor(deps: GhostControllerDeps, trackName: string, playerId: string) {
        this.deps = deps;
        this.trackName = trackName;
        this.playerId = playerId;
        this.rebuild();
    }

    setEnabled(enabled: boolean): void {
        this.enabled = enabled;
    }

    isEnabled(): boolean {
        return this.enabled;
    }

    setTrack(trackName: string): void {
        if (this.trackName === trackName) return;
        this.trackName = trackName;
        this.lastBuiltMs = null;
        this.rebuild();
    }

    /**
     * Sample the ghost at the given lap clock (ms since the current
     * lap's start-line crossing). Returns null when there is no ghost
     * to draw.
     *
     * Cheap PB-change detection: poll `getBestFor` and rebuild if the
     * stored ms differs from the last rebuild. Avoids a callback
     * subscription on PlayerManager and keeps the controller pull-only.
     */
    sample(lapClockMs: number): GhostFrame | null {
        if (!this.enabled) return null;
        const currentBestMs = this.deps.playerManager.getBestFor(this.trackName, this.playerId);
        if (currentBestMs !== this.lastBuiltMs) {
            this.rebuild();
        }
        if (!this.replay) return null;
        return this.replay.sample(lapClockMs);
    }

    /**
     * E23.4 — live gap between the player and the ghost. Projects the
     * player position onto the saved best-lap path, returns
     * `lapClockMs - projectedLapTime`. Positive = player is behind the
     * ghost at the same point; negative = player is ahead. Null when
     * disabled / no PB / no lap clock.
     */
    gapMs(pos: { x: number; y: number }, lapClockMs: number): number | null {
        if (!this.enabled) return null;
        const currentBestMs = this.deps.playerManager.getBestFor(this.trackName, this.playerId);
        if (currentBestMs !== this.lastBuiltMs) {
            this.rebuild();
        }
        if (!this.replay || !this.cachedPath) return null;
        const projected = projectLapTime(pos, this.cachedPath, this.replay.getTotalMs());
        return lapClockMs - projected;
    }

    private rebuild(): void {
        const path = this.deps.playerManager.getBestPathFor(this.trackName, this.playerId);
        const ms = this.deps.playerManager.getBestFor(this.trackName, this.playerId);
        if (!path || path.length === 0 || ms === null || ms <= 0) {
            this.replay = null;
            this.cachedPath = null;
            this.lastBuiltMs = null;
            return;
        }
        this.replay = buildReplay(path, ms);
        this.cachedPath = path;
        this.lastBuiltMs = ms;
    }
}
