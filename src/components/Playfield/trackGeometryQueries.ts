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
/**
 * The original lookup: walks every wall segment in order and returns the
 * first one closer than half a car length. Kept as the reference the grid
 * lookup below is tested against; the game no longer calls it per step.
 */
export function getWallHitFullScan(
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

// ---------------------------------------------------------------------
// E62.2 — grid lookup. Same answer as the full scan, without walking every
// segment 120 times a second.
//
// Segments are numbered in the order the full scan visits them. A query
// looks only at the grid cells under the car, and among the segments found
// there it returns the hit with the LOWEST number: that is the segment the
// full scan would have returned first. The distance and normal are computed
// by the same expressions as in the full scan, so the result is identical
// to the bit.
// ---------------------------------------------------------------------

const WALL_CELL = 128;
/** Slack on the query box, far above any rounding in the distance math. */
const WALL_QUERY_PAD = 2;
/** A segment covering more cells than this is kept in a list every query checks. */
const WALL_MAX_CELLS_PER_SEGMENT = 4096;

interface WallGrid {
    signature: number;
    usesWalls: boolean;
    /** Segment number -> polyline index and index of its first point. */
    segLine: Int32Array;
    segPoint: Int32Array;
    cells: Map<number, number[]>;
    /** Segments too large to rasterise; always candidates. */
    everywhere: number[];
    stamp: Uint32Array;
    query: number;
}

const wallGrids = new WeakMap<number[][][], WallGrid>();

function wallLines(collision: LayerCollision): { lines: number[][][]; usesWalls: boolean } {
    if (collision.kind === 'ribbons' && collision.walls && collision.walls.length > 0) {
        return { lines: collision.walls, usesWalls: true };
    }
    return { lines: collision.boundaries, usesWalls: false };
}

/** Cheap fingerprint so a list that was appended to in place gets a new grid. */
function wallSignature(lines: number[][][]): number {
    let sig = lines.length;
    for (let w = 0; w < lines.length; w++) {
        const line = lines[w];
        sig = sig * 31 + line.length;
        if (line.length > 0) sig += line[0][0] * 3 + line[0][1] * 7 + line[line.length - 1][0] * 11 + line[line.length - 1][1] * 13;
        sig %= 1e15;
    }
    return sig;
}

function cellKey(cx: number, cy: number): number {
    // Cantor-free packing: cells are within +-2^20 for any real track.
    return (cx + 1048576) * 2097152 + (cy + 1048576);
}

function buildWallGrid(lines: number[][][], usesWalls: boolean, signature: number): WallGrid {
    let count = 0;
    for (const line of lines) count += usesWalls ? Math.max(0, line.length - 1) : line.length;
    const segLine = new Int32Array(count);
    const segPoint = new Int32Array(count);
    const cells = new Map<number, number[]>();
    const everywhere: number[] = [];
    let n = 0;
    for (let w = 0; w < lines.length; w++) {
        const line = lines[w];
        const segs = usesWalls ? line.length - 1 : line.length;
        for (let i = 0; i < segs; i++, n++) {
            segLine[n] = w;
            segPoint[n] = i;
            const a = line[i];
            const b = usesWalls ? line[i + 1] : line[(i + 1) % line.length];
            const x0 = Math.min(a[0], b[0]), x1 = Math.max(a[0], b[0]);
            const y0 = Math.min(a[1], b[1]), y1 = Math.max(a[1], b[1]);
            // A segment with a NaN or infinite coordinate can never be within
            // reach in the full scan either (its distance is NaN or infinite).
            if (!Number.isFinite(x0) || !Number.isFinite(x1) || !Number.isFinite(y0) || !Number.isFinite(y1)) continue;
            const cx0 = Math.floor(x0 / WALL_CELL), cx1 = Math.floor(x1 / WALL_CELL);
            const cy0 = Math.floor(y0 / WALL_CELL), cy1 = Math.floor(y1 / WALL_CELL);
            if ((cx1 - cx0 + 1) * (cy1 - cy0 + 1) > WALL_MAX_CELLS_PER_SEGMENT || Math.abs(cx0) > 1e6 || Math.abs(cx1) > 1e6 || Math.abs(cy0) > 1e6 || Math.abs(cy1) > 1e6) {
                everywhere.push(n);
                continue;
            }
            for (let cy = cy0; cy <= cy1; cy++) {
                for (let cx = cx0; cx <= cx1; cx++) {
                    const key = cellKey(cx, cy);
                    const list = cells.get(key);
                    if (list) list.push(n); else cells.set(key, [n]);
                }
            }
        }
    }
    return { signature, usesWalls, segLine, segPoint, cells, everywhere, stamp: new Uint32Array(count), query: 0 };
}

function wallGridFor(lines: number[][][], usesWalls: boolean): WallGrid {
    const signature = wallSignature(lines);
    let grid = wallGrids.get(lines);
    if (!grid || grid.signature !== signature || grid.usesWalls !== usesWalls) {
        grid = buildWallGrid(lines, usesWalls, signature);
        wallGrids.set(lines, grid);
    }
    return grid;
}

/** The full scan's test of one segment, expression for expression. */
function testWallSegment(
    collision: LayerCollision,
    lines: number[][][],
    usesWalls: boolean,
    w: number,
    i: number,
    carPos: Vector,
    carHalfLength: number,
): WallHit | null {
    const line = lines[w];
    if (usesWalls) {
        const isOuter = (w % 2) === 0;
        const start = new Vector(line[i][0], line[i][1]);
        const end = new Vector(line[i + 1][0], line[i + 1][1]);
        const lineDist = Vector.dist(carPos, closestPointOnLine(start, end, carPos));
        if (lineDist < carHalfLength) {
            const bv = Vector.sub(end, start);
            let n = new Vector(isOuter ? bv.y : -bv.y, isOuter ? -bv.x : bv.x);
            n = n.normalize();
            return { distance: lineDist, normalVector: n, wallStart: start, wallEnd: end };
        }
        return null;
    }
    const a = line[i];
    const b = line[(i + 1) % line.length];
    const start = new Vector(a[0], a[1]);
    const end = new Vector(b[0], b[1]);
    const lineDist = Vector.dist(carPos, closestPointOnLine(start, end, carPos));
    if (lineDist < carHalfLength) {
        const boundaryVector = Vector.sub(end, start);
        let normalVector = new Vector(-boundaryVector.y, boundaryVector.x);
        normalVector = normalVector.mult(collision.inwardSign[w] || 1);
        if (collision.kind === 'outerWithHoles' && w !== collision.outerIndex) {
            normalVector = normalVector.mult(-1);
        }
        normalVector = normalVector.normalize();
        return { distance: lineDist, normalVector, wallStart: start, wallEnd: end };
    }
    return null;
}

/** How many wall segments a lookup at this spot has to consider (diagnostics and tests). */
export function wallCandidateCount(collision: LayerCollision, carPos: Vector, carHalfLength: number): number {
    let count = 0;
    visitWallCandidates(collision, carPos, carHalfLength, () => { count++; });
    return count;
}

/** Calls `visit` once for every segment that could be within reach of the car. */
function visitWallCandidates(
    collision: LayerCollision,
    carPos: Vector,
    carHalfLength: number,
    visit: (segment: number, grid: WallGrid, lines: number[][][]) => void,
): void {
    const { lines, usesWalls } = wallLines(collision);
    if (lines.length === 0) return;
    const grid = wallGridFor(lines, usesWalls);
    const reach = carHalfLength + WALL_QUERY_PAD;
    // A NaN position or reach matches nothing in the full scan either.
    if (!(reach > 0) || !Number.isFinite(carPos.x) || !Number.isFinite(carPos.y) || !Number.isFinite(reach)) {
        if (reach === Infinity) for (let n = 0; n < grid.segLine.length; n++) visit(n, grid, lines);
        return;
    }
    grid.query = (grid.query + 1) >>> 0;
    if (grid.query === 0) { grid.stamp.fill(0); grid.query = 1; }
    for (const n of grid.everywhere) visit(n, grid, lines);
    const cx0 = Math.floor((carPos.x - reach) / WALL_CELL), cx1 = Math.floor((carPos.x + reach) / WALL_CELL);
    const cy0 = Math.floor((carPos.y - reach) / WALL_CELL), cy1 = Math.floor((carPos.y + reach) / WALL_CELL);
    if ((cx1 - cx0 + 1) * (cy1 - cy0 + 1) > grid.cells.size + 64) {
        // The reach covers more cells than exist: walk the cells instead.
        for (const list of grid.cells.values()) {
            for (const n of list) {
                if (grid.stamp[n] === grid.query) continue;
                grid.stamp[n] = grid.query;
                visit(n, grid, lines);
            }
        }
        return;
    }
    for (let cy = cy0; cy <= cy1; cy++) {
        for (let cx = cx0; cx <= cx1; cx++) {
            const list = grid.cells.get(cellKey(cx, cy));
            if (!list) continue;
            for (const n of list) {
                if (grid.stamp[n] === grid.query) continue;
                grid.stamp[n] = grid.query;
                visit(n, grid, lines);
            }
        }
    }
}

export function getWallHit(
    collision: LayerCollision,
    carPos: Vector,
    carHalfLength: number,
): WallHit | null {
    let best: WallHit | null = null;
    let bestSegment = Infinity;
    const usesWalls = wallLines(collision).usesWalls;
    visitWallCandidates(collision, carPos, carHalfLength, (n, grid, lines) => {
        if (n >= bestSegment) return;
        const hit = testWallSegment(collision, lines, usesWalls, grid.segLine[n], grid.segPoint[n], carPos, carHalfLength);
        if (hit) { best = hit; bestSegment = n; }
    });
    return best;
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
