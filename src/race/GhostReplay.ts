/**
 * E23.1 — pure replay sampler for the best-lap ghost.
 *
 * Takes the stored best-lap path (an `[x, y][]` of downsampled
 * waypoints, ~800 max) and the total lap time in milliseconds. Returns
 * a handle that, given a lap-clock value, produces the ghost's
 * interpolated position + heading.
 *
 * Timing model is uniform: each waypoint owns an equal slice of the
 * total time. Story 23.5 (optional polish) introduces a higher-fidelity
 * per-tick schema; v1 derives everything from the data already saved.
 *
 * Per the user's lifecycle ask (2026-05-30): the ghost is **not**
 * active before lap start (`t < 0` → null) and **vanishes** the
 * moment its replay finishes (`t > totalMs` → null). The renderer
 * checks for null and simply draws nothing.
 */

export interface GhostFrame {
    x: number;
    y: number;
    angle: number;
}

export interface GhostReplay {
    sample(lapClockMs: number): GhostFrame | null;
    getTotalMs(): number;
    getWaypointCount(): number;
}

/**
 * E23.4 — project a world-space position onto the best-lap path and
 * return the virtual lap time at the closest point. Used by the HUD
 * delta read-out: compare `lapClockMs - projectLapTime(carPos)` to
 * see how the live driver is doing vs the ghost. Positive delta =
 * behind, negative = ahead.
 *
 * Brute-force per-segment foot-of-perpendicular search. 800
 * waypoints × 60 Hz = ~48k ops/sec, sub-ms even on weak hardware.
 */
export function projectLapTime(
    pos: { x: number; y: number },
    path: [number, number][],
    totalMs: number,
): number {
    const n = path.length;
    if (n < 2) return 0;
    const segCount = n - 1;
    let bestDist2 = Infinity;
    let bestProgress = 0; // segment-units along the path (0..segCount)
    for (let i = 0; i < segCount; i++) {
        const ax = path[i][0], ay = path[i][1];
        const bx = path[i + 1][0], by = path[i + 1][1];
        const dx = bx - ax, dy = by - ay;
        const len2 = dx * dx + dy * dy;
        let t = 0;
        if (len2 > 0) {
            t = ((pos.x - ax) * dx + (pos.y - ay) * dy) / len2;
            if (t < 0) t = 0;
            else if (t > 1) t = 1;
        }
        const fx = ax + dx * t;
        const fy = ay + dy * t;
        const dxp = pos.x - fx, dyp = pos.y - fy;
        const d2 = dxp * dxp + dyp * dyp;
        if (d2 < bestDist2) {
            bestDist2 = d2;
            bestProgress = i + t;
        }
    }
    return (bestProgress / segCount) * totalMs;
}

export function buildReplay(
    path: [number, number][],
    totalMs: number,
): GhostReplay {
    const waypoints = path;
    const n = waypoints.length;

    return {
        getTotalMs(): number {
            return totalMs;
        },
        getWaypointCount(): number {
            return n;
        },
        sample(lapClockMs: number): GhostFrame | null {
            if (n === 0) return null;
            if (lapClockMs < 0) return null;
            if (lapClockMs > totalMs) return null;

            if (n === 1) {
                return { x: waypoints[0][0], y: waypoints[0][1], angle: 0 };
            }

            // n-1 segments of equal duration.
            const segCount = n - 1;
            const segMs = totalMs / segCount;
            // Clamp at the trailing edge so sample(totalMs) lands at the
            // last waypoint with the final heading rather than rolling
            // past it.
            const rawIdx = lapClockMs / segMs;
            const segIdx = Math.min(segCount - 1, Math.floor(rawIdx));
            const t = Math.min(1, rawIdx - segIdx);

            const a = waypoints[segIdx];
            const b = waypoints[segIdx + 1];
            const x = a[0] + (b[0] - a[0]) * t;
            const y = a[1] + (b[1] - a[1]) * t;
            const angle = Math.atan2(b[1] - a[1], b[0] - a[0]);
            return { x, y, angle };
        },
    };
}
