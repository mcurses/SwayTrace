/**
 * Pure geometry helpers used by Track. Pulled out of Track.ts in E34.1
 * so the math is testable + reusable without dragging in the whole
 * Track state graph.
 *
 * `getWallHit` / `distanceToLayerChunks` were planned for extraction
 * too but they depend on Track-instance state (boundaries, ringAreas,
 * extraLayers, …) and migrating them cleanly requires the layer-
 * geometry split (E34.2). They stay on Track for now.
 */
import { constrain } from '../../utils/Utils';
import Vector from '../../utils/Vector';

export function closestPointOnLine(start: Vector, end: Vector, point: Vector): Vector {
    const startToEnd = Vector.sub(end, start);
    const startToPoint = Vector.sub(point, start);
    const magnitude = startToEnd.mag();
    const startToEndNormalized = startToEnd.normalize();
    let dot = startToPoint.dot(startToEndNormalized);
    dot = constrain(dot, 0, magnitude);
    return Vector.add(start, startToEndNormalized.mult(dot));
}

/** Shoelace-formula signed area. Positive = CCW, negative = CW. */
export function computeSignedArea(points: number[][]): number {
    if (points.length < 3) return 0;
    let area = 0;
    const n = points.length;
    for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        area += points[i][0] * points[j][1];
        area -= points[j][0] * points[i][1];
    }
    return area / 2;
}
