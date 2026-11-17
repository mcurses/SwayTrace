/**
 * E60.5 — the shortest lap the server believes.
 *
 * The server does not simulate the cars, so it cannot prove a lap. It can
 * refuse the impossible ones: a lap cannot be faster than the track's
 * centre line driven at a speed no car reaches.
 *
 * The ceiling is deliberately generous. The fastest car, boosted, in a
 * drift, tops out near 28 000 px/s in the client simulation (measured
 * 2026-11-17: 23 146 px/s gripping); honest laps are several times
 * slower because they have corners. The length is measured as the open
 * polyline through the centre-path nodes, which is never longer than the
 * driven curve, and halved for cut corners. An honest lap is never
 * refused; a made-up one on a long track is.
 */
export const LAP_SPEED_CEILING_PX_PER_S = 30_000;
const CUT_CORNER_FACTOR = 0.5;

export function centerLineLength(nodes: unknown): number {
    if (!Array.isArray(nodes)) return 0;
    let length = 0;
    let prev: { x: number; y: number } | null = null;
    for (const n of nodes) {
        const x = Number((n as any)?.x);
        const y = Number((n as any)?.y);
        if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
        if (prev) length += Math.hypot(x - prev.x, y - prev.y);
        prev = { x, y };
    }
    return length;
}

/** Shortest believable lap in ms for a centre line; never below the floor. */
export function minLapMsForCenterLine(nodes: unknown, floorMs: number): number {
    const ms = (centerLineLength(nodes) * CUT_CORNER_FACTOR / LAP_SPEED_CEILING_PX_PER_S) * 1000;
    return Math.max(floorMs, Math.floor(ms));
}

/**
 * Per-track lower bounds, read from the shared track files on demand.
 * A track the server has no file for (built-in or private) gets the floor.
 */
export class LapBounds {
    private cache = new Map<string, number>();

    constructor(
        private readonly readTrack: (trackId: string) => { centerPath?: unknown } | null,
        private readonly floorMs: number,
        private readonly maxMs: number,
    ) {}

    minLapMs(trackId: string): number {
        const hit = this.cache.get(trackId);
        if (hit !== undefined) return hit;
        const track = this.readTrack(trackId);
        const ms = track ? minLapMsForCenterLine(track.centerPath, this.floorMs) : this.floorMs;
        if (this.cache.size > 2000) this.cache.clear();
        this.cache.set(trackId, ms);
        return ms;
    }

    /** A track file changed (published, republished, removed). */
    invalidate(trackId: string): void {
        this.cache.delete(trackId);
    }

    believable(trackId: string, lapMs: number): boolean {
        return Number.isFinite(lapMs) && lapMs >= this.minLapMs(trackId) && lapMs <= this.maxMs;
    }
}
