import { LayerTransition } from "../editor/EditorState";

/**
 * Runtime evaluator for E07.3 layer transitions. Each frame, call
 * `apply(car)` AFTER physics; if the car's centre is inside a transition
 * polygon AND the car wasn't already inside it last frame, swap
 * `car.layer` to the transition's `toLayer` (when the car's previous
 * layer matches `fromLayer`). Tracks last-triggered id to prevent
 * retriggering while still inside.
 */
export class LayerTransitionController {
    private transitions: LayerTransition[] = [];
    private lastInsideId: string | null = null;

    setTransitions(transitions: LayerTransition[]): void {
        this.transitions = transitions;
        this.lastInsideId = null;
    }

    /** E18.4 — read-only access for the renderer's ramp-tilt pass. */
    getTransitions(): readonly LayerTransition[] {
        return this.transitions;
    }

    /**
     * @returns the transition that fired this frame (or null). Story 7.4 will
     * read this to apply the ramp's launchZVelocity to car.vz.
     *
     * Transitions are BIDIRECTIONAL — the same polygon swaps the car between
     * its two adjacent layers regardless of approach direction. The
     * launch impulse (when present) only applies in the authored direction.
     */
    /**
     * E14.6 — Distance from (x, y) to the nearest transition polygon
     * whose layers include `layer`. Returns 0 when inside any such
     * polygon, otherwise the minimum Euclidean distance from the point
     * to any polygon edge. Used by the fade gate to suppress fade in
     * the ramp area: inside the ramp polygon = no fade; nearby = partial
     * fade; far = full fade.
     *
     * Transition polygons are typically narrow strips along the ramp,
     * not points, so centroid distance under-counts how close the car
     * actually is to the ramp surface. Point-to-segment is the right
     * metric.
     *
     * Returns +Infinity when no relevant transition exists.
     */
    distanceToNearestTransitionInvolving(x: number, y: number, layer: number): number {
        let best = Infinity;
        for (const t of this.transitions) {
            if (t.fromLayer !== layer && t.toLayer !== layer) continue;
            if (pointInPolygon(x, y, t.polygon)) return 0;
            for (let i = 0; i < t.polygon.length; i++) {
                const a = t.polygon[i];
                const b = t.polygon[(i + 1) % t.polygon.length];
                const d = pointToSegmentDistance(x, y, a[0], a[1], b[0], b[1]);
                if (d < best) best = d;
            }
        }
        return best;
    }

    apply(car: { position: { x: number; y: number }; layer: number; renderLayer?: number }): LayerTransition | null {
        let currentlyInside: LayerTransition | null = null;
        for (const t of this.transitions) {
            if (pointInPolygon(car.position.x, car.position.y, t.polygon)) {
                currentlyInside = t;
                break;
            }
        }

        // E18.1 — smooth visual scale across the ramp. When inside a
        // transition polygon, renderLayer lerps from fromLayer to
        // toLayer based on geometric progress along the polygon's long
        // axis. When outside, snap to the integer layer.
        if (!currentlyInside) {
            this.lastInsideId = null;
            if (car.renderLayer !== undefined) car.renderLayer = car.layer;
            return null;
        }

        const t = rampProgress(car.position, currentlyInside.polygon);
        car.renderLayer = currentlyInside.fromLayer + t * (currentlyInside.toLayer - currentlyInside.fromLayer);

        if (currentlyInside.id === this.lastInsideId) {
            // Still inside the same zone — don't retrigger the integer swap.
            return null;
        }

        this.lastInsideId = currentlyInside.id;

        // Fire in either direction so the car can backtrack across a seam.
        if (car.layer === currentlyInside.fromLayer) {
            car.layer = currentlyInside.toLayer;
            return currentlyInside;
        }
        if (car.layer === currentlyInside.toLayer) {
            car.layer = currentlyInside.fromLayer;
            return currentlyInside;
        }
        return null;
    }
}

/**
 * E18.1 — progress of (x, y) along the ramp polygon's long axis.
 * Returns t in [0, 1] where 0 = prev-side edge, 1 = next-side edge.
 * Assumes the polygon was built by `buildSeamPolygon` (vertex order
 * prev+n, next+n, next-n, prev-n) so midpoint(v0, v3) is the prev
 * side and midpoint(v1, v2) is the next side.
 */
function rampProgress(p: { x: number; y: number }, polygon: number[][]): number {
    if (polygon.length < 4) return 0.5;
    const ax = (polygon[0][0] + polygon[3][0]) / 2;
    const ay = (polygon[0][1] + polygon[3][1]) / 2;
    const bx = (polygon[1][0] + polygon[2][0]) / 2;
    const by = (polygon[1][1] + polygon[2][1]) / 2;
    const dx = bx - ax;
    const dy = by - ay;
    const lenSq = dx * dx + dy * dy;
    // Degenerate polygon (collapsed to a single point): pick the
    // side the point is on relative to the polygon centre by signed
    // distance along the +n normal. Returns 0 (entry) or 1 (exit) so
    // car.renderLayer snaps to a real integer layer instead of being
    // stuck at the midpoint 0.5.
    if (lenSq === 0) {
        // Use the normal of the polygon (v3 - v0) so 0/1 still reflect
        // which side of the seam the point sits on.
        const nx = polygon[3][0] - polygon[0][0];
        const ny = polygon[3][1] - polygon[0][1];
        const dot = (p.x - ax) * nx + (p.y - ay) * ny;
        return dot >= 0 ? 1 : 0;
    }
    const t = ((p.x - ax) * dx + (p.y - ay) * dy) / lenSq;
    return Math.max(0, Math.min(1, t));
}

/** Shortest Euclidean distance from a point to the line segment a→b. */
function pointToSegmentDistance(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
    const dx = bx - ax, dy = by - ay;
    const lenSq = dx * dx + dy * dy;
    if (lenSq === 0) return Math.hypot(px - ax, py - ay);
    const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
    return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/**
 * Ray-cast point-in-polygon test. Polygon is given as an array of [x,y]
 * vertices, implicitly closed (last → first edge).
 */
export function pointInPolygon(x: number, y: number, polygon: number[][]): boolean {
    let inside = false;
    for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
        const xi = polygon[i][0], yi = polygon[i][1];
        const xj = polygon[j][0], yj = polygon[j][1];
        const intersects = ((yi > y) !== (yj > y)) &&
            (x < ((xj - xi) * (y - yi)) / (yj - yi + Number.EPSILON) + xi);
        if (intersects) inside = !inside;
    }
    return inside;
}
