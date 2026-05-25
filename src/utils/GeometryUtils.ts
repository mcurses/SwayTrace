/**
 * Shared 2D geometry helpers. Anything that needs to be in sync across
 * the runtime (LayerTransitionController) and the editor pipeline
 * (LayerChunker, BoundsGenerator) should live here so divergent
 * epsilons / edge-case behaviour can't accumulate over time.
 */

/**
 * Ray-cast point-in-polygon test. Polygon is given as an array of
 * [x, y] vertices, implicitly closed (last → first edge). Horizontal
 * edges (yi === yj) get a tiny epsilon added to the denominator so the
 * division stays finite — matters in practice when chunker output has
 * exactly axis-aligned ribbon segments.
 */
export function pointInPolygon(x: number, y: number, polygon: number[][]): boolean {
    let inside = false;
    for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
        const xi = polygon[i][0], yi = polygon[i][1];
        const xj = polygon[j][0], yj = polygon[j][1];
        const dy = yj - yi;
        // Guard horizontal edges (dy === 0) without changing the
        // intersection result for non-horizontal ones. Number.EPSILON
        // is the smallest representable float-add that won't shift any
        // real result.
        const intersects = ((yi > y) !== (yj > y))
            && (x < ((xj - xi) * (y - yi)) / (dy + Number.EPSILON) + xi);
        if (intersects) inside = !inside;
    }
    return inside;
}

/**
 * Shortest Euclidean distance from a point to a segment (clamped at
 * endpoints). Used by collision push-out and layer-transition glow
 * falloff. Previously duplicated in Track, LayerTransitionController.
 */
export function pointToSegmentDistance(
    px: number, py: number,
    ax: number, ay: number,
    bx: number, by: number,
): number {
    const dx = bx - ax, dy = by - ay;
    const lenSq = dx * dx + dy * dy;
    let t = lenSq === 0 ? 0 : ((px - ax) * dx + (py - ay) * dy) / lenSq;
    if (t < 0) t = 0; else if (t > 1) t = 1;
    const cx = ax + t * dx, cy = ay + t * dy;
    return Math.hypot(px - cx, py - cy);
}
