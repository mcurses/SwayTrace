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
    // E19.3 fix — the mountain's baseLayer. Lets the shadow pass
    // compute height-above-base = `layer - featureBaseLayer` instead
    // of (incorrectly) using the absolute layer as height. Without
    // this, a mountain spanning [-20, +5] only emits shadows from
    // rings at L>0, which gives a tiny shadow on a huge mountain.
    featureBaseLayer: number;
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
 * The base layer is always the biggest, darkest ring; the peak is
 * always the smallest, lightest. Walks in either direction so the
 * peak can be more-positive OR more-negative than the base
 * (negative = farther from camera, per E15 parallax semantics).
 * Returns an empty array when the layer range is invalid.
 */
export function expandMountainRings(feature: TerrainFeature): MountainRing[] {
    if (feature.kind !== 'mountain') return [];
    const baseL = feature.baseLayer;
    const peakL = feature.peakLayer;
    // E21.1 — layerGap controls how many layers to skip between rings.
    // Default 1 = one ring per integer layer (legacy). Larger gaps drop
    // intermediate rings, which is critical for tall mountains: a
    // baseLayer=-20, peakLayer=5 mountain at gap=1 emits 26 rings →
    // 26 path-fills per frame + 26 shadow contributions; at gap=5 it
    // emits ~6 rings. Always include the peak so the silhouette stays
    // crisp at the top.
    const gap = Math.max(1, Math.round(feature.layerGap ?? 1));
    const span = Math.abs(peakL - baseL);
    if (span < 0 || feature.baseRadius <= 0) return [];
    const dir = peakL === baseL ? 0 : (peakL > baseL ? 1 : -1);
    // Number of ring positions (inclusive of base, plus the peak even
    // if it's mid-gap). Always at least 1 (the base ring).
    const intermediate = Math.floor(span / gap);
    const peakInGrid = (span % gap) === 0;
    const totalRings = 1 + intermediate + (peakInGrid ? 0 : 1);

    const rings: MountainRing[] = [];
    for (let i = 0; i < totalRings; i++) {
        // The last ring is always the peak; the rest step by `gap`.
        const isLastNonGrid = !peakInGrid && i === totalRings - 1;
        const L = isLastNonGrid ? peakL : baseL + i * gap * dir;
        // rank: 0 at base (biggest), totalRings-1 at peak (smallest)
        const t = totalRings === 1 ? 0.5 : i / (totalRings - 1);
        // P042 — peak-shrink is per-mountain configurable via
        // `feature.steepness` ∈ [0, 1]. Undefined falls back to the
        // legacy 0.75 (peak == 25% of base). 0 = cylinder, 1 = cone.
        const steepness = Math.max(0, Math.min(1, feature.steepness ?? 0.75));
        const shrink = 1 - steepness * t;
        // Mild radius wobble so concentric rings don't look stamped.
        const wobble = 0.92 + 0.16 * hash01(feature.seed, L * 7919);
        const radius = feature.baseRadius * shrink * wobble;

        // Fill: prefer the user's per-mountain color gradient when both
        // baseColor and peakColor are set (P035). Otherwise fall back
        // to the procedural HSL ramp so existing tracks render
        // unchanged. HSL fallback: hue 110 (mossy green) → 30 (warm
        // rock) → 0 (snow desat), saturation drops, lightness rises.
        let fillCss: string;
        if (feature.baseColor && feature.peakColor) {
            fillCss = lerpHexColor(feature.baseColor, feature.peakColor, t);
        } else {
            const hue = 110 - 80 * t;
            const sat = 32 - 25 * t;        // less saturated near peak
            const light = 26 + 50 * t;      // base ~26%, peak ~76%
            fillCss = `hsl(${hue.toFixed(0)}, ${sat.toFixed(0)}%, ${light.toFixed(0)}%)`;
        }
        const strokeCss = `hsla(0, 0%, 0%, 0.35)`;

        rings.push({
            layer: L,
            featureBaseLayer: baseL,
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
    // E21.1 — only the layers that actually have rings (gap-aware).
    // Returning every integer layer when the rings are sparse would
    // make the composite pass iterate empty layers for nothing.
    return expandMountainRings(feature).map(r => r.layer);
}

/**
 * P035 — lerp two CSS hex colors in sRGB space at parameter t ∈ [0,1].
 * Accepts "#rrggbb" or "#rgb"; returns "#rrggbb". Unparseable inputs
 * fall back to the `a` color (safer than throwing in the render path).
 */
function lerpHexColor(a: string, b: string, t: number): string {
    const A = parseHex(a);
    const B = parseHex(b);
    if (!A || !B) return a;
    const tt = Math.max(0, Math.min(1, t));
    const r = Math.round(A.r + (B.r - A.r) * tt);
    const g = Math.round(A.g + (B.g - A.g) * tt);
    const bl = Math.round(A.b + (B.b - A.b) * tt);
    return `#${toHex(r)}${toHex(g)}${toHex(bl)}`;
}

function parseHex(s: string): { r: number; g: number; b: number } | null {
    const m = s.trim().replace(/^#/, '');
    if (m.length === 3) {
        const r = parseInt(m[0] + m[0], 16);
        const g = parseInt(m[1] + m[1], 16);
        const b = parseInt(m[2] + m[2], 16);
        if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) return null;
        return { r, g, b };
    }
    if (m.length === 6) {
        const r = parseInt(m.slice(0, 2), 16);
        const g = parseInt(m.slice(2, 4), 16);
        const b = parseInt(m.slice(4, 6), 16);
        if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) return null;
        return { r, g, b };
    }
    return null;
}

function toHex(n: number): string {
    const clamped = Math.max(0, Math.min(255, n | 0));
    return clamped.toString(16).padStart(2, '0');
}
