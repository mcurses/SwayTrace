/**
 * E45.1 — binary coverage mask → slice polygons (outer rings + holes).
 *
 * Wraps d3-contour (the same library the mountain metaball bake uses)
 * at a 0.5 iso-threshold over a 0/1 field, then Douglas-Peucker
 * simplifies each ring and culls specks below a minimum area. Output
 * stays in pixel coordinates; `ringsToLocal` maps to centered local
 * units for storage on the feature. Pure module — no DOM/GL.
 */
import { contours as d3contours } from 'd3-contour';
import { simplifyRing } from './simplify';

export interface SlicePolygon {
    /** Outer boundary, unclosed point list in pixel coords. */
    outer: number[][];
    /** Hole rings (unclosed). Empty when the shape is solid. */
    holes: number[][][];
}

export interface MaskToPolygonsOptions {
    /** Douglas-Peucker tolerance in pixels (≈1–2 smooths the pixel staircase). */
    simplifyTolerance: number;
    /** Polygons (and holes) with |area| below this many px² are dropped. */
    minArea: number;
    /** Drop hole rings entirely (silhouette mode "fill holes"). */
    dropHoles?: boolean;
}

function ringArea(ring: number[][]): number {
    let a = 0;
    for (let i = 0; i < ring.length; i++) {
        const [x1, y1] = ring[i];
        const [x2, y2] = ring[(i + 1) % ring.length];
        a += x1 * y2 - x2 * y1;
    }
    return Math.abs(a / 2);
}

/** Strip the GeoJSON duplicate end point and simplify. */
function cleanRing(ring: number[][], tolerance: number): number[][] {
    const open = ring.length >= 2
        && ring[0][0] === ring[ring.length - 1][0]
        && ring[0][1] === ring[ring.length - 1][1]
        ? ring.slice(0, -1)
        : ring.slice();
    return simplifyRing(open, tolerance);
}

export function maskToSlicePolygons(
    mask: ArrayLike<number>,
    width: number,
    height: number,
    opts: MaskToPolygonsOptions,
): SlicePolygon[] {
    const generator = d3contours().size([width, height]).thresholds([0.5]);
    // d3-contour accepts array-likes at runtime; typed as number[].
    const features = generator(mask as unknown as number[]);
    if (features.length === 0) return [];

    const out: SlicePolygon[] = [];
    for (const poly of features[0].coordinates) {
        const outerRaw = poly[0];
        if (!outerRaw || outerRaw.length < 4) continue;
        const outer = cleanRing(outerRaw, opts.simplifyTolerance);
        if (outer.length < 3 || ringArea(outer) < opts.minArea) continue;

        const holes: number[][][] = [];
        if (!opts.dropHoles) {
            for (let i = 1; i < poly.length; i++) {
                const hole = cleanRing(poly[i], opts.simplifyTolerance);
                if (hole.length >= 3 && ringArea(hole) >= opts.minArea) holes.push(hole);
            }
        }
        out.push({ outer, holes });
    }
    return out;
}

/**
 * Map pixel-space polygons to centered local coordinates:
 * `local = (px - size/2) / pxPerUnit`. With `flipY` the y axis inverts
 * around the image center (WebGL readPixels rows run bottom-to-top).
 */
export function ringsToLocal(
    polys: SlicePolygon[],
    width: number,
    height: number,
    pxPerUnit: number,
    flipY = false,
): SlicePolygon[] {
    const mapPoint = (p: number[]): number[] => [
        (p[0] - width / 2) / pxPerUnit,
        flipY ? (height / 2 - p[1]) / pxPerUnit : (p[1] - height / 2) / pxPerUnit,
    ];
    const mapRing = (r: number[][]): number[][] => r.map(mapPoint);
    return polys.map(p => ({
        outer: mapRing(p.outer),
        holes: p.holes.map(mapRing),
    }));
}
