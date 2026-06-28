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

/**
 * Effective world-space height of a car for its daytime CONTACT shadow
 * (E50). The shadow offset on the ground = CAR_SHADOW_HEIGHT * (sin/elev),
 * so this controls how far the attached drop shadow stretches in the sun
 * direction. The old value (1.5, alongside HEIGHT_PER_LAYER=50) was ~3% of a
 * layer — invisible at midday. The car sprite is ~55u long; a real car's
 * height/length is ~0.3-0.4. The shadow only reads as visible once its offset
 * clears the car body (~27u half-length), so the value must be large enough
 * that `height / elevation` exceeds that even at midday (highest elevation
 * ≈ 0.62 per P020): 25 / 0.62 ≈ 40u at noon (clearly peeking out the sun side)
 * up to 25 / 0.12 ≈ 208u at dusk — long, but consistent with how mountains and
 * bridges lengthen at low sun. Tunable for feel.
 */
export const CAR_SHADOW_HEIGHT = 25;
