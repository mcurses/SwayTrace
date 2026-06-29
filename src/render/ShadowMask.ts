/**
 * E49 — Unified shadow-mask accumulator with a MONOTONIC-DARKEN contract.
 *
 * The invariant this type exists to guarantee:
 *
 *   A shadow can only ever DARKEN. Two overlapping shadows are no lighter
 *   than either one alone. Nothing a shadow does may ever LIGHTEN a pixel.
 *
 * Mechanism: every caster silhouette is rasterised INDEPENDENTLY as opaque
 * black via `source-over`. source-over(black over black) is idempotent and
 * source-over(black over transparent) is just black — so overlaps can never
 * cancel and never exceed full black, REGARDLESS of any polygon's winding.
 *
 * Why this matters (the bug it kills): the legacy receiver pass accumulated
 * many casters (d3-contour mountain/model blobs + chunker bridge rings) into
 * ONE shared Path2D and filled it with the default nonzero winding rule.
 * Those casters do not share a winding convention, so where an opposite-wound
 * pair overlapped, the winding numbers summed to zero → an unfilled HOLE in
 * the mask → "negative shadow" (a lighter cut inside an already-dark band,
 * e.g. a prop on a bridge lightening the under-bridge shadow). Filling each
 * caster on its own removes winding from the cross-caster equation entirely.
 *
 * Winding STILL applies WITHIN a single caster: pass one Path2D whose outer
 * ring + its own holes are internally consistent (e.g. a d3-contour donut)
 * and its nonzero fill renders the hole correctly. The contract only forbids
 * batching DISTINCT casters into a single fill.
 *
 * The accumulator does not own transforms or clearing — the caller sets the
 * mask canvas's transform and clears it, unions casters here, optionally
 * clips the union to a road shape, then composites the mask canvas (multiply).
 */
export class ShadowMask {
    constructor(
        private readonly ctx: CanvasRenderingContext2D,
        private readonly color: string = '#000',
    ) {}

    /**
     * Union ONE caster silhouette into the mask. Filled with `source-over`
     * opaque black, so it can only add darkness — never cancel existing
     * darkness, never exceed full black. Holes within this caster render via
     * the path's own (internally consistent) winding.
     */
    addCaster(path: Path2D): void {
        this.ctx.globalCompositeOperation = 'source-over';
        this.ctx.fillStyle = this.color;
        this.ctx.fill(path);
    }

    /**
     * Union many casters — each as its OWN fill, never batched. Equivalent to
     * calling {@link addCaster} per element; exists to make the "one fill per
     * caster" contract obvious at call sites.
     */
    addCasters(paths: Iterable<Path2D>): void {
        for (const p of paths) this.addCaster(p);
    }

    /**
     * Intersect the accumulated mask with a shape (e.g. the road surface) via
     * `destination-in`: keep mask pixels only where `image` covers them.
     */
    clipTo(image: CanvasImageSource, dx = 0, dy = 0): void {
        this.ctx.globalCompositeOperation = 'destination-in';
        this.ctx.drawImage(image, dx, dy);
    }

    /**
     * Intersect the accumulated mask with a path (e.g. the union of mountain /
     * prop silhouettes) via a SINGLE `destination-in` fill. One fill of the
     * combined path keeps the union region (nonzero fill of the subpaths); the
     * ctx must be in the same transform the path coordinates are in (the
     * per-layer perspective), matching how the casters were filled.
     */
    clipToPath(path: Path2D): void {
        this.ctx.globalCompositeOperation = 'destination-in';
        this.ctx.fillStyle = this.color;
        this.ctx.fill(path);
    }
}
