/**
 * E21.1 — Collectible spawn helper. Pure function: given a seed + the
 * track centerline, return a world XY that sits on the road with a
 * small safety margin from the wall.
 *
 * Deterministic by design so the multiplayer story (E21.5) can broadcast
 * just the seed and every client computes the same XY locally — saves
 * the server from needing track data at runtime (it's currently a
 * stateless relay).
 */

export interface Collectible {
    id: string;
    seed: number;
    x: number;
    y: number;
    layer: number;
}

export interface CenterlineForSpawn {
    /** Resampled centerline points in world coords. */
    samples: { x: number; y: number }[];
    /**
     * Per-sample WIDTH MULTIPLIER (unitless, typically ~1.0). Same length
     * as `samples`. The actual half-width at sample i is
     *     halfWidth * widthSeries[i]
     * (matching the convention in AutoShrink.ts:53 and Track.ts:792).
     */
    widthSeries: number[];
    /** Base half-width in world units (multiplied by widthSeries[i] for the local value). */
    halfWidth: number;
}

/** World-unit gap between the orb's centre and the wall — keeps it visibly on the road. */
export const SAFETY_MARGIN = 20;

/**
 * Deterministic PRNG (mulberry32). Same family the particle system
 * uses (ParticleSystem.mulberry32) — re-implemented here to keep this
 * module dependency-free. Pull both into `src/utils/Rng.ts` if a third
 * caller ever wants the same generator.
 */
function mulberry32(seed: number): () => number {
    let t = seed >>> 0;
    return () => {
        t = (t + 0x6D2B79F5) >>> 0;
        let r = t;
        r = Math.imul(r ^ (r >>> 15), r | 1);
        r ^= r + Math.imul(r ^ (r >>> 7), r | 61);
        return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
    };
}

export function spawnCollectible(
    seed: number,
    centerline: CenterlineForSpawn,
): { x: number; y: number; layer: number } {
    const n = centerline.samples.length;
    // Degenerate cases: never crash, fall back to a safe default.
    if (n === 0) return { x: 0, y: 0, layer: 0 };
    if (n === 1) {
        const s = centerline.samples[0];
        return { x: s.x, y: s.y, layer: 0 };
    }

    const rng = mulberry32(seed);
    // Pick an interior sample (skip the very first/last so we have
    // neighbours to derive a tangent from).
    const idx = 1 + Math.floor(rng() * (n - 2));
    const here = centerline.samples[idx];
    const prev = centerline.samples[idx - 1];
    const next = centerline.samples[idx + 1];

    // Tangent = direction from prev to next; normal = perpendicular.
    const tx = next.x - prev.x;
    const ty = next.y - prev.y;
    const tLen = Math.hypot(tx, ty);
    if (tLen === 0) {
        // Coincident neighbours — drop the lateral offset, just return the sample point.
        return { x: here.x, y: here.y, layer: 0 };
    }
    const nx = -ty / tLen;
    const ny = tx / tLen;

    // Lateral offset ∈ [-1, 1] × usable half-width (after safety margin).
    // P067 — widthSeries[idx] is a unitless MULTIPLIER (~1.0), NOT a
    // world-unit width. Real road half-width at this sample is
    // `halfWidth * widthSeries[idx]`. Previous code treated the multiplier
    // as a width directly, which collapsed `usable` to 0 (orbs always
    // landed on the centerline) — or worse, ended up on the wrong scale
    // entirely. See AutoShrink.ts:53 / Track.ts:792 for the same
    // formula used by collision + grain rendering.
    const widthMult = centerline.widthSeries[idx] ?? 1;
    const localHalfWidth = centerline.halfWidth * widthMult;
    const usable = Math.max(0, localHalfWidth - SAFETY_MARGIN);
    const lateral = (rng() * 2 - 1) * usable;

    return {
        x: here.x + nx * lateral,
        y: here.y + ny * lateral,
        layer: 0,
    };
}
