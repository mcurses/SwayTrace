/**
 * Shared geometry constants for the 2.5-D world. Everything that
 * needs to project between layers (shadows, lighting bake, ramp
 * surfaces, car-shadow occluder math) reads the same source of
 * truth from here.
 *
 * Was duplicated as `HEIGHT_PER_LAYER` in WorldRenderer.ts and
 * `HEIGHT_PER_LAYER_FOR_LIGHTING` in Track.ts with a manual
 * "KEEP IN SYNC" comment — promoted to a single export in E34.0.
 */

/** World-space vertical distance between two adjacent layers. */
export const HEIGHT_PER_LAYER = 50;
