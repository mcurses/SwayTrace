/**
 * E45.1 — Douglas-Peucker simplification for closed rings.
 *
 * d3-contour emits staircase contours at pixel resolution; a tolerance
 * around 1–2 px collapses the stairs into clean diagonals while keeping
 * true corners. Pure module — shared by the slicer pipeline and tests.
 */

/** Perpendicular distance from p to the segment a–b. */
function perpDist(p: number[], a: number[], b: number[]): number {
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const lenSq = dx * dx + dy * dy;
    if (lenSq === 0) return Math.hypot(p[0] - a[0], p[1] - a[1]);
    const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / lenSq));
    return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

/** Classic DP on an open polyline; returns kept indices (incl. endpoints). */
function dpIndices(points: number[][], from: number, to: number, tolerance: number, keep: boolean[]): void {
    let maxD = -1;
    let maxI = -1;
    for (let i = from + 1; i < to; i++) {
        const d = perpDist(points[i], points[from], points[to]);
        if (d > maxD) { maxD = d; maxI = i; }
    }
    if (maxD > tolerance && maxI !== -1) {
        keep[maxI] = true;
        dpIndices(points, from, maxI, tolerance, keep);
        dpIndices(points, maxI, to, tolerance, keep);
    }
}

/**
 * Simplify a closed ring (unclosed point list, no duplicate endpoint).
 * The ring is cut at two mutually-farthest anchor points so the DP
 * endpoints are stable regardless of where index 0 happens to fall.
 * Always returns at least 3 points (or the input when already ≤ 3).
 */
export function simplifyRing(ring: number[][], tolerance: number): number[][] {
    const n = ring.length;
    if (n <= 3 || tolerance <= 0) return ring.slice();

    // Anchor 1: index 0. Anchor 2: the point farthest from it.
    let far = 1;
    let farD = -1;
    for (let i = 1; i < n; i++) {
        const d = (ring[i][0] - ring[0][0]) ** 2 + (ring[i][1] - ring[0][1]) ** 2;
        if (d > farD) { farD = d; far = i; }
    }

    const keep = new Array<boolean>(n).fill(false);
    keep[0] = true;
    keep[far] = true;
    // Two open halves: 0..far and far..n (wrapping back to 0).
    dpIndices(ring, 0, far, tolerance, keep);
    const wrapped = ring.slice(far).concat(ring.slice(0, 1)); // far..n-1, 0
    const keepWrapped = new Array<boolean>(wrapped.length).fill(false);
    keepWrapped[0] = true;
    keepWrapped[wrapped.length - 1] = true;
    dpIndices(wrapped, 0, wrapped.length - 1, tolerance, keepWrapped);
    for (let i = 1; i < wrapped.length - 1; i++) {
        if (keepWrapped[i]) keep[(far + i) % n] = true;
    }

    const out: number[][] = [];
    for (let i = 0; i < n; i++) if (keep[i]) out.push(ring[i]);
    if (out.length < 3) return ring.slice(0, 3);
    return out;
}
