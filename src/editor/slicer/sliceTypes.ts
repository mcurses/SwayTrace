/**
 * E45.2 — shared types between the ModelSlicer orchestrator, the
 * three.js render backend, and the editor UI. Pure type module so
 * tests and UI code never have to touch three.js.
 */
import { SlicePolygon } from './maskToSlicePolygons';
import { SliceSlab } from './slicePlan';

export type MaskMode = 'crossSection' | 'silhouette';
export type UpAxis = 'y' | 'z';

/** One offscreen render result (RGBA, tightly packed). */
export interface SliceImage {
    data: Uint8ClampedArray;
    width: number;
    height: number;
}

export interface LoadedModelInfo {
    triangleCount: number;
    /**
     * Up-axis extent in NORMALIZED model units: the backend recenters
     * the model at the origin and scales so the footprint's larger
     * dimension is exactly 1.
     */
    heightExtent: { min: number; max: number };
    /** Pixels per normalized local unit in rendered slice images. */
    pxPerUnit: number;
}

/**
 * Render backend contract. The only production implementation is
 * `threeBackend.ts` (lazily imported, three.js); tests inject fakes.
 */
export interface SliceRenderBackend {
    load(data: ArrayBuffer, opts: { upAxis: UpAxis; flipUp: boolean }): Promise<LoadedModelInfo>;
    /** Coverage mask for a slab. Covered pixels have alpha ≥ 128. */
    renderMask(slab: SliceSlab, mode: MaskMode): SliceImage;
    /** Textured unlit render of the slab band, transparent background. */
    renderColor(slab: SliceSlab): SliceImage;
    dispose(): void;
}

/** Everything the import dialog lets the user tune. */
export interface SliceParams {
    sliceCount: number;
    upAxis: UpAxis;
    flipUp: boolean;
    maskMode: MaskMode;
    /** Silhouette mode only: drop interior holes from the contours. */
    fillHoles: boolean;
    /** Simplify tolerance in pixels (≈1–3). */
    detail: number;
    /** Min polygon area as % of the slice image (speck cull). */
    minAreaPct: number;
    colorMode: 'average' | 'dominant';
    satAdjust: number;
    lightAdjust: number;
}

export const DEFAULT_SLICE_PARAMS: SliceParams = {
    sliceCount: 8,
    upAxis: 'y',
    flipUp: false,
    maskMode: 'crossSection',
    fillHoles: false,
    detail: 1.5,
    minAreaPct: 0.05,
    colorMode: 'average',
    satAdjust: 1,
    lightAdjust: 1,
};

/** One baked slice: contours in centered local units + mono color. */
export interface ModelSlice {
    polygons: SlicePolygon[];
    /** CSS hex; null only when the slice has no polygons. */
    fillCss: string | null;
}

export interface SliceResult {
    /** Index 0 = bottom slab. Empty slabs keep their entry. */
    slices: ModelSlice[];
    stats: {
        triangleCount: number;
        totalVertices: number;
    };
}
