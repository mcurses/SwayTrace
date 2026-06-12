/**
 * E45.1 — slab planning math for the model slicer.
 *
 * Divides the model's up-axis extent into N equal slabs. Each slice
 * has a `band` [lo, hi] (used by the silhouette mask pass and the
 * color pass) and a `cut` height at the slab center (used by the
 * cross-section capping pass). Pure module.
 */

export interface SliceSlab {
    /** Slice index, 0 = bottom. */
    index: number;
    /** Up-axis extent of this slab: [lo, hi]. */
    band: [number, number];
    /** Cross-section cut height (slab center). */
    cut: number;
}

export function computeSlicePlan(
    extent: { min: number; max: number },
    count: number,
): SliceSlab[] {
    const span = extent.max - extent.min;
    if (count <= 0 || span <= 0) return [];
    const step = span / count;
    const slabs: SliceSlab[] = [];
    for (let i = 0; i < count; i++) {
        const lo = extent.min + i * step;
        slabs.push({
            index: i,
            band: [lo, lo + step],
            cut: lo + step / 2,
        });
    }
    return slabs;
}
