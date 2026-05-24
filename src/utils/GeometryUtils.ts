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
