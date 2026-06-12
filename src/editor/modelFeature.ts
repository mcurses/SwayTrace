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
