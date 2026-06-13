/**
 * E48 — car shadow sizing on a ramp surface.
 *
 * The per-ramp shadow pass (`ShadowRenderer.drawShadowsForOneRamp`) used
 * `(carLayer - recvLayer(tFor(carPos))) * HEIGHT_PER_LAYER + CAR_HEIGHT`
 * for the car's projection height. `tFor`/`recvLayer` extrapolate
 * linearly outside the ramp polygon, so a car on the adjacent flat road
 * (t ≈ -1.2) produced headHeight ≈ 125 units — a giant detached streak
 * cast across the ramp by a car that isn't even on it. On-ramp, the
 * E47 `renderLayer` and the shadow's own `tFor` disagree, leaving the
 * shadow detached even mid-ramp.
 *
 * The car rides ON the ramp surface, so its shadow there is just a
 * contact shadow of height `CAR_HEIGHT + jump(carZ)`. This pure helper
 * encodes that plus the "only when the car is on THIS ramp" gate.
 */

export const RAMP_CAR_SHADOW_T_TOLERANCE = 0.05;

export interface RampCarShadowSweep {
    /** True when the car is not on this ramp — skip its ramp shadow. */
    skip: boolean;
    /** Projection height above the ramp surface (world units). */
    height: number;
}

export function rampCarShadowSweep(
    tCar: number,
    carZ: number,
    carHeight: number,
    tolerance: number = RAMP_CAR_SHADOW_T_TOLERANCE,
): RampCarShadowSweep {
    if (!Number.isFinite(tCar) || tCar < -tolerance || tCar > 1 + tolerance) {
        return { skip: true, height: 0 };
    }
    const z = Math.max(0, carZ);
    return { skip: false, height: carHeight + z };
}
