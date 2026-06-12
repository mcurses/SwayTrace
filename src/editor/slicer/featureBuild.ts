/**
 * E45.4 — SliceResult → SlicedModelFeature.
 *
 * Pure construction shared by the import dialog (place) and tests.
 * Leading/trailing empty slices are trimmed (they only shift the layer
 * mapping without rendering anything); interior empties are kept so a
 * model with a true gap keeps its height alignment.
 */
import { SlicedModelFeature } from '../EditorState';
import { SliceResult } from './sliceTypes';

export interface BuildFeatureOptions {
    /** World units per local unit (footprint width). */
    scale: number;
    baseLayer?: number;
    layerGap?: number;
    sourceName?: string;
    importParams?: Record<string, unknown>;
}

export function buildSlicedModelFeature(result: SliceResult, opts: BuildFeatureOptions): SlicedModelFeature {
    let first = 0;
    let last = result.slices.length - 1;
    while (first <= last && result.slices[first].polygons.length === 0) first++;
    while (last >= first && result.slices[last].polygons.length === 0) last--;

    const slices = result.slices.slice(first, last + 1).map(s => ({
        polygons: s.polygons.map(p => ({
            outer: p.outer.map(pt => [pt[0], pt[1]]),
            holes: p.holes && p.holes.length > 0 ? p.holes.map(h => h.map(pt => [pt[0], pt[1]])) : undefined,
        })),
        fillCss: s.fillCss,
    }));

    return {
        id: `model_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        kind: 'model',
        x: 0,
        y: 0,
        scale: opts.scale,
        yawDeg: 0,
        baseLayer: opts.baseLayer ?? 0,
        layerGap: opts.layerGap ?? 1,
        slices,
        sourceName: opts.sourceName,
        importParams: opts.importParams,
    };
}
