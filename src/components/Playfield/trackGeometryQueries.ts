/**
 * Pure geometry helpers used by Track. Pulled out of Track.ts in E34.1
 * (closestPointOnLine + computeSignedArea) and E34.5 (getWallHit, after
 * the layer-geometry split made LayerCollision a plain data shape that
 * could be passed as an argument).
 */
import { constrain } from '../../utils/Utils';
import Vector from '../../utils/Vector';
import { LayerCollision } from './TrackLayerGeometry';

export interface WallHit {
    distance: number;
    normalVector: Vector;
    wallStart: Vector;
    wallEnd: Vector;
}

/**
 * Pure collision step over a single LayerCollision snapshot. Returns
 * the first wall edge within `carHalfLength` of the car position, or
 * null when nothing is touching.
 *
 * The two halves correspond to the two collision topologies:
 *  - `ribbons` with `walls`: chunked figure-8 / multi-region tracks
 *    walk OPEN polylines so chunk cap edges don't block the car at
 *    seams. Inward normal is recovered from the wall index parity
 *    (even = outer; odd = inner; see chunker's `generateOpenRibbon`).
 *  - `outerWithHoles` (legacy single-ring + holes): close each ring,
 *    flip the normal on holes by `inwardSign` * (-1 unless outer).
 */
export function getWallHit(
    collision: LayerCollision,
    carPos: Vector,
    carHalfLength: number,
): WallHit | null {
    if (collision.kind === 'ribbons' && collision.walls && collision.walls.length > 0) {
        for (let w = 0; w < collision.walls.length; w++) {
            const wall = collision.walls[w];
            const isOuter = (w % 2) === 0;
            for (let i = 0; i < wall.length - 1; i++) {
                const start = new Vector(wall[i][0], wall[i][1]);
                const end = new Vector(wall[i + 1][0], wall[i + 1][1]);
                const lineDist = Vector.dist(carPos, closestPointOnLine(start, end, carPos));
                if (lineDist < carHalfLength) {
                    const bv = Vector.sub(end, start);
                    let n = new Vector(isOuter ? bv.y : -bv.y, isOuter ? -bv.x : bv.x);
                    n = n.normalize();
                    return { distance: lineDist, normalVector: n, wallStart: start, wallEnd: end };
                }
            }
        }
        return null;
    }

    for (let side = 0; side < collision.boundaries.length; side++) {
        const sideBoundaries = collision.boundaries[side];
        for (let i = 0; i < sideBoundaries.length; i++) {
            const a = sideBoundaries[i];
            const b = sideBoundaries[(i + 1) % sideBoundaries.length];
            const start = new Vector(a[0], a[1]);
            const end = new Vector(b[0], b[1]);
            const lineDist = Vector.dist(carPos, closestPointOnLine(start, end, carPos));
            if (lineDist < carHalfLength) {
                const boundaryVector = Vector.sub(end, start);
                let normalVector = new Vector(-boundaryVector.y, boundaryVector.x);
                normalVector = normalVector.mult(collision.inwardSign[side] || 1);
                if (collision.kind === 'outerWithHoles' && side !== collision.outerIndex) {
                    normalVector = normalVector.mult(-1);
                }
                normalVector = normalVector.normalize();
                return { distance: lineDist, normalVector, wallStart: start, wallEnd: end };
            }
        }
    }
    return null;
}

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
