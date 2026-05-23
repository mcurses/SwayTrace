/**
 * E15 — Mountain terrain renderer.
 *
 * A mountain is a stack of concentric rings, one per integer layer from
 * `baseLayer` up to `peakLayer`. Each ring renders into its layer's
 * canvas; the 2.5D composite paints lower layers first so the smaller
 * peak rings stack visually above the base — giving a fake-perspective
 * mountain silhouette without any 3D math.
 *
 * Pure: no DOM/canvas refs. Caller paints with the returned style.
 */

import { TerrainFeature } from './EditorState';

export interface MountainRing {
    layer: number;
    x: number;
    y: number;
    radius: number;     // world units
    fillCss: string;
    strokeCss: string;
}

/** Deterministic 0..1 from a seed + key. Cheap LCG-style hash. */
function hash01(seed: number, key: number): number {
    let h = (seed * 1664525 + key * 1013904223) | 0;
    h ^= h >>> 13;
    h = Math.imul(h, 0x85ebca6b);
    h ^= h >>> 16;
    return ((h >>> 0) % 100000) / 100000;
}

/**
 * Expand a mountain feature into its concentric per-layer rings.
 * Ordered from base (largest, darkest) to peak (smallest, lightest).
 * Returns an empty array when the layer range is invalid.
 */
export function expandMountainRings(feature: TerrainFeature): MountainRing[] {
    if (feature.kind !== 'mountain') return [];
    const baseLayer = Math.min(feature.baseLayer, feature.peakLayer);
    const peakLayer = Math.max(feature.baseLayer, feature.peakLayer);
    const layerCount = peakLayer - baseLayer + 1;
    if (layerCount <= 0 || feature.baseRadius <= 0) return [];

    const rings: MountainRing[] = [];
    for (let L = baseLayer; L <= peakLayer; L++) {
        const rankFromBase = L - baseLayer;
        // Linear shrink from base radius to ~25% at the peak.
        const shrink = layerCount === 1 ? 1 : 1 - 0.75 * (rankFromBase / (layerCount - 1));
        // Mild radius wobble so concentric rings don't look stamped.
        const wobble = 0.92 + 0.16 * hash01(feature.seed, L * 7919);
        const radius = feature.baseRadius * shrink * wobble;

        // Fill: darker earth at base, lighter / snow at peak.
        // HSL: hue 110 (mossy green) → 30 (warm rock) → 0 (snow desat).
        const t = layerCount === 1 ? 0.5 : rankFromBase / (layerCount - 1);
        const hue = 110 - 80 * t;
        const sat = 32 - 25 * t;        // less saturated near peak
        const light = 26 + 50 * t;      // base ~26%, peak ~76%
        const fillCss = `hsl(${hue.toFixed(0)}, ${sat.toFixed(0)}%, ${light.toFixed(0)}%)`;
        const strokeCss = `hsla(0, 0%, 0%, 0.35)`;

        rings.push({
            layer: L,
            x: feature.x,
            y: feature.y,
            radius,
            fillCss,
            strokeCss,
        });
    }
    return rings;
}

/** Union of layers a feature touches — used by getUsedRenderLayers. */
export function mountainLayers(feature: TerrainFeature): number[] {
    const baseLayer = Math.min(feature.baseLayer, feature.peakLayer);
    const peakLayer = Math.max(feature.baseLayer, feature.peakLayer);
    const out: number[] = [];
    for (let L = baseLayer; L <= peakLayer; L++) out.push(L);
    return out;
}
