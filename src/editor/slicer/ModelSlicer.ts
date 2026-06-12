/**
 * E45.2 — model slicing orchestrator.
 *
 * Drives a SliceRenderBackend slab-by-slab and reduces each render to
 * polygons (S45.1 cores) + one mono color. Pure with respect to the
 * backend — no three.js / DOM here, so the whole pipeline is unit
 * testable with a fake backend. The production backend lives in
 * `threeBackend.ts` and is reached only via dynamic import so it
 * lands in a separate webpack chunk.
 */
import { maskToSlicePolygons, ringsToLocal } from './maskToSlicePolygons';
import { extractSliceColor } from './sliceColor';
import { computeSlicePlan } from './slicePlan';
import {
    ModelSlice,
    SliceImage,
    SliceParams,
    SliceRenderBackend,
    SliceResult,
} from './sliceTypes';

/** Coverage field (0/1) from a rendered mask's alpha channel. */
function coverageFromRgba(img: SliceImage, alphaMin = 128): Float64Array {
    const n = img.width * img.height;
    const field = new Float64Array(n);
    for (let i = 0; i < n; i++) {
        field[i] = img.data[i * 4 + 3] >= alphaMin ? 1 : 0;
    }
    return field;
}

export class ModelSlicer {
    constructor(private backend: SliceRenderBackend) {}

    async slice(data: ArrayBuffer, params: SliceParams): Promise<SliceResult> {
        const info = await this.backend.load(data, {
            upAxis: params.upAxis,
            flipUp: params.flipUp,
        });
        const plan = computeSlicePlan(info.heightExtent, params.sliceCount);

        const slices: ModelSlice[] = [];
        let totalVertices = 0;
        for (const slab of plan) {
            const mask = this.backend.renderMask(slab, params.maskMode);
            const field = coverageFromRgba(mask);
            const minArea = (params.minAreaPct / 100) * mask.width * mask.height;
            const pixelPolys = maskToSlicePolygons(field, mask.width, mask.height, {
                simplifyTolerance: params.detail,
                minArea,
                dropHoles: params.maskMode === 'silhouette' && params.fillHoles,
            });

            if (pixelPolys.length === 0) {
                slices.push({ polygons: [], fillCss: null });
                continue;
            }

            // flipY: GL readPixels rows run bottom-to-top; local +y must
            // match the renderer's world mapping (verified by probe 25).
            const polygons = ringsToLocal(pixelPolys, mask.width, mask.height, info.pxPerUnit, true);
            for (const p of polygons) {
                totalVertices += p.outer.length;
                for (const h of p.holes) totalVertices += h.length;
            }

            const colorImg = this.backend.renderColor(slab);
            const fillCss = extractSliceColor(colorImg.data, {
                mode: params.colorMode,
                satAdjust: params.satAdjust,
                lightAdjust: params.lightAdjust,
            });
            slices.push({ polygons, fillCss });
        }

        // A covered slab can still produce no color (e.g. fully
        // transparent texture in the band): inherit from the nearest
        // slice that has one, preferring below (the visually adjacent
        // ring when stacked).
        for (let i = 0; i < slices.length; i++) {
            if (slices[i].polygons.length === 0 || slices[i].fillCss) continue;
            for (let d = 1; d < slices.length; d++) {
                const below = slices[i - d];
                const above = slices[i + d];
                const donor = (below && below.fillCss) ? below : (above && above.fillCss) ? above : null;
                if (donor) { slices[i].fillCss = donor.fillCss; break; }
            }
        }

        return {
            slices,
            stats: {
                triangleCount: info.triangleCount,
                totalVertices,
            },
        };
    }

    dispose(): void {
        this.backend.dispose();
    }
}
