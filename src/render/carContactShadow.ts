/**
 * E50 — car contact shadow on its OWN layer.
 *
 * The only daytime car shadow used to be the receiver-projection in
 * `drawShadowsForReceiver`, whose height was `(carLayer - L) * HEIGHT_PER_LAYER
 * + CAR_HEIGHT`. That meant:
 *   - on the car's own layer the height was just CAR_HEIGHT (1.5 ≈ invisible),
 *   - on a bridge it projected a large DISPLACED shadow down onto layer 0,
 *   - on a ramp the rising renderLayer produced a detached streak.
 *
 * The car rides ON its current surface, so its shadow there is a CONTACT
 * shadow of a fixed visible height (`CAR_SHADOW_HEIGHT + jump`). It is cast
 * ONLY on the car's own (rounded) render layer — cars do not project down onto
 * lower layers (a solid bridge occludes the sun from the road below, and the
 * downward projection was the detached/displaced shadow). Tall static casters
 * (mountains/chunks) still project down; only the car changed.
 *
 * This pure helper encodes the "own layer only + visible contact height"
 * decision so it is unit-tested and can't silently regress to a downward
 * projection.
 */
import { CAR_SHADOW_HEIGHT } from './geometry';

export interface CarContactShadow {
    /** True when this receiver layer should draw the car's contact shadow. */
    cast: boolean;
    /** Contact-shadow projection height above the surface (world units). */
    height: number;
}

export function carContactShadow(
    carRenderLayer: number,
    receiverLayer: number,
    carZ: number,
    shadowHeight: number = CAR_SHADOW_HEIGHT,
): CarContactShadow {
    // Cast only on the car's own layer. Off-ramp cars have an integer render
    // layer; rounding tolerates tiny float drift. A receiver above OR below the
    // car gets nothing — no downward projection.
    if (!Number.isFinite(carRenderLayer) || Math.round(carRenderLayer) !== receiverLayer) {
        return { cast: false, height: 0 };
    }
    const z = Math.max(0, carZ);
    return { cast: true, height: shadowHeight + z };
}
