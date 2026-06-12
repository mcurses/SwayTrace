/**
 * E45.3 — sliced-model feature → per-layer blobs.
 *
 * Unlike mountains there is no field/marching step: the polygons were
 * baked at import time. This only applies the feature's cheap 2D
 * placement transform (scale, yaw, translate) and wraps each slice
 * polygon in the MountainBlob shape the composite + shadow passes
 * already consume. Pure module — both the runtime bake
 * (TrackTerrainFeatures via computeMountainBlobs) and the editor
 * preview share it.
 */
import { SlicedModelFeature } from './EditorState';
import { decimatePolygon, MountainBlob, SIMPLE_TARGET } from './mountainMetaball';

const MODEL_STROKE = 'hsla(0, 0%, 0%, 0.35)'; // same as mountain rings

/** Ray-cast even-odd point-in-ring test (ring = unclosed [x,y] list). */
function pointInRing(wx: number, wy: number, ring: number[][]): boolean {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const xi = ring[i][0], yi = ring[i][1];
        const xj = ring[j][0], yj = ring[j][1];
        const intersect = (yi > wy) !== (yj > wy)
            && wx < ((xj - xi) * (wy - yi)) / (yj - yi) + xi;
        if (intersect) inside = !inside;
    }
    return inside;
}

/**
 * E45 P129 — true iff the world point lands on the model's visible
 * silhouette (any slice's outer ring, minus that slice's holes). Used
 * for click-to-select so the whole shape is grabbable — not just a
 * small center disc like mountains. Applies the same scale/yaw/
 * translate transform as the blob bake.
 */
export function pointInModelFeature(feature: SlicedModelFeature, wx: number, wy: number): boolean {
    const rad = (feature.yawDeg * Math.PI) / 180;
    const c = Math.cos(rad);
    const s = Math.sin(rad);
    // Inverse-transform the query point into local space (cheaper than
    // transforming every ring vertex, and avoids per-call allocation).
    const lx0 = (wx - feature.x) / feature.scale;
    const ly0 = (wy - feature.y) / feature.scale;
    const lx = c * lx0 + s * ly0;   // inverse rotation (transpose)
    const ly = -s * lx0 + c * ly0;
    for (const slice of feature.slices) {
        for (const poly of slice.polygons) {
            if (!poly.outer || poly.outer.length < 3) continue;
            if (!pointInRing(lx, ly, poly.outer)) continue;
            let inHole = false;
            for (const hole of poly.holes ?? []) {
                if (pointInRing(lx, ly, hole)) { inHole = true; break; }
            }
            if (!inHole) return true;
        }
    }
    return false;
}

export function expandSlicedModelBlobs(feature: SlicedModelFeature): MountainBlob[] {
    const gap = Math.max(1, Math.round(feature.layerGap ?? 1));
    const rad = (feature.yawDeg * Math.PI) / 180;
    const c = Math.cos(rad);
    const s = Math.sin(rad);
    const tf = (p: number[]): number[] => [
        feature.x + feature.scale * (c * p[0] - s * p[1]),
        feature.y + feature.scale * (s * p[0] + c * p[1]),
    ];

    const blobs: MountainBlob[] = [];
    for (let i = 0; i < feature.slices.length; i++) {
        const slice = feature.slices[i];
        if (!slice || slice.polygons.length === 0) continue;
        const layer = feature.baseLayer + i * gap;
        const fillCss = slice.fillCss ?? '#808080';
        for (const poly of slice.polygons) {
            if (!poly.outer || poly.outer.length < 3) continue;
            const polygon = poly.outer.map(tf);
            let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
            for (const [px, py] of polygon) {
                if (px < minX) minX = px;
                if (px > maxX) maxX = px;
                if (py < minY) minY = py;
                if (py > maxY) maxY = py;
            }
            blobs.push({
                layer,
                polygon,
                simplePolygon: decimatePolygon(polygon, SIMPLE_TARGET),
                aabb: [minX, minY, maxX, maxY],
                dominantFeatureId: feature.id,
                fillCss,
                strokeCss: MODEL_STROKE,
                holes: poly.holes && poly.holes.length > 0
                    ? poly.holes.map(h => h.map(tf))
                    : undefined,
            });
        }
    }
    return blobs;
}
