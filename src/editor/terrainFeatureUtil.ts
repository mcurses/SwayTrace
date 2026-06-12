/**
 * E45.3 — kind-generic terrain feature accessors.
 *
 * The shadow passes and layer accounting need "how high does this
 * feature reach" and "how wide is its footprint" without caring
 * whether it's a mountain or a sliced model. Pure module.
 *
 * All helpers narrow on `kind === 'model'` and route EVERYTHING else
 * through the mountain branch: bundles in the wild contain terrain
 * features the legacy code tolerated leniently (expandMountainRings
 * returns [] for unknown kinds), and a `.slices` access on such an
 * object would throw mid-composite.
 */
import { MountainFeature, SlicedModelFeature, TerrainFeature } from './EditorState';
import { mountainLayers } from './mountainTerrain';

function modelLayerGap(f: SlicedModelFeature): number {
    return Math.max(1, Math.round(f.layerGap ?? 1));
}

/** Highest layer the feature renders on. */
export function featureTopLayer(f: TerrainFeature): number {
    if (f.kind === 'model') {
        return f.baseLayer + Math.max(0, f.slices.length - 1) * modelLayerGap(f);
    }
    const m = f as MountainFeature;
    return Math.max(m.baseLayer ?? 0, m.peakLayer ?? 0);
}

/** Lowest layer the feature renders on. */
export function featureBottomLayer(f: TerrainFeature): number {
    if (f.kind === 'model') return f.baseLayer;
    const m = f as MountainFeature;
    return Math.min(m.baseLayer ?? 0, m.peakLayer ?? 0);
}

/**
 * Approximate footprint radius in world units — drives the shadow
 * anchor ellipse and view culls. Models: local footprint is
 * normalized to max dimension 1, so radius ≈ scale / 2.
 */
export function featureFootprintRadius(f: TerrainFeature): number {
    if (f.kind === 'model') return f.scale / 2;
    return (f as MountainFeature).baseRadius ?? 0;
}

/** Every layer the feature actually renders on (gap-aware). */
export function featureLayers(f: TerrainFeature): number[] {
    if (f.kind === 'model') {
        const gap = modelLayerGap(f);
        const layers: number[] = [];
        for (let i = 0; i < f.slices.length; i++) {
            if (!f.slices[i] || f.slices[i].polygons.length === 0) continue;
            layers.push(f.baseLayer + i * gap);
        }
        return layers;
    }
    return mountainLayers(f);
}
