/**
 * E45.1 — representative mono-color for a rendered slice.
 *
 * `average` is the literal mean of covered pixels (texture averages can
 * go muddy, hence the optional saturation/lightness adjustments).
 * `dominant` quantizes covered pixels into coarse RGB buckets and
 * averages within the most populous bucket — better for slices whose
 * texture is split between few distinct colors. Pure module.
 */

export interface SliceColorOptions {
    mode: 'average' | 'dominant';
    /** Alpha (0–255) at or above which a pixel counts as covered. Default 128. */
    alphaThreshold?: number;
    /** Multiplier on HSL saturation, clamped to [0, 1]. Default 1. */
    satAdjust?: number;
    /** Multiplier on HSL lightness, clamped to [0, 1]. Default 1. */
    lightAdjust?: number;
}

const BUCKET_BITS = 4; // 4 bits/channel → 4096 buckets

export function extractSliceColor(
    rgba: ArrayLike<number>,
    opts: SliceColorOptions,
): string | null {
    const alphaMin = opts.alphaThreshold ?? 128;
    const n = Math.floor(rgba.length / 4);

    let r = 0;
    let g = 0;
    let b = 0;
    if (opts.mode === 'average') {
        let count = 0;
        for (let i = 0; i < n; i++) {
            if (rgba[i * 4 + 3] < alphaMin) continue;
            r += rgba[i * 4];
            g += rgba[i * 4 + 1];
            b += rgba[i * 4 + 2];
            count++;
        }
        if (count === 0) return null;
        r /= count; g /= count; b /= count;
    } else {
        // Dominant: histogram into coarse buckets, then average the
        // actual pixels of the winning bucket (truer than bucket center).
        const shift = 8 - BUCKET_BITS;
        const counts = new Map<number, { n: number; r: number; g: number; b: number }>();
        let best: { n: number; r: number; g: number; b: number } | null = null;
        for (let i = 0; i < n; i++) {
            if (rgba[i * 4 + 3] < alphaMin) continue;
            const pr = rgba[i * 4];
            const pg = rgba[i * 4 + 1];
            const pb = rgba[i * 4 + 2];
            const key = ((pr >> shift) << (2 * BUCKET_BITS)) | ((pg >> shift) << BUCKET_BITS) | (pb >> shift);
            let bucket = counts.get(key);
            if (!bucket) { bucket = { n: 0, r: 0, g: 0, b: 0 }; counts.set(key, bucket); }
            bucket.n++; bucket.r += pr; bucket.g += pg; bucket.b += pb;
            if (!best || bucket.n > best.n) best = bucket;
        }
        if (!best) return null;
        r = best.r / best.n; g = best.g / best.n; b = best.b / best.n;
    }

    const satAdjust = opts.satAdjust ?? 1;
    const lightAdjust = opts.lightAdjust ?? 1;
    if (satAdjust !== 1 || lightAdjust !== 1) {
        const [hh, ss, ll] = rgbToHsl(r, g, b);
        const adjusted = hslToRgb(
            hh,
            Math.max(0, Math.min(1, ss * satAdjust)),
            Math.max(0, Math.min(1, ll * lightAdjust)),
        );
        [r, g, b] = adjusted;
    }
    return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

function toHex(v: number): string {
    return Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
    r /= 255; g /= 255; b /= 255;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const l = (max + min) / 2;
    if (max === min) return [0, 0, l];
    const d = max - min;
    const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    let h: number;
    if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) / 6;
    else if (max === g) h = ((b - r) / d + 2) / 6;
    else h = ((r - g) / d + 4) / 6;
    return [h, s, l];
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
    if (s === 0) {
        const v = l * 255;
        return [v, v, v];
    }
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
    const p = 2 * l - q;
    const channel = (t: number): number => {
        if (t < 0) t += 1;
        if (t > 1) t -= 1;
        if (t < 1 / 6) return p + (q - p) * 6 * t;
        if (t < 1 / 2) return q;
        if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
        return p;
    };
    return [channel(h + 1 / 3) * 255, channel(h) * 255, channel(h - 1 / 3) * 255];
}
