/**
 * P118 — absolute-direction steering math for touch joystick.
 *
 * Translates the joystick's screen-space aim vector (where the player
 * wants the car to go) into a steering correction relative to the
 * car's current heading. The car still respects its physics-defined
 * turn rate; we just always push steer toward the target heading.
 *
 * Coordinate notes:
 *   - Joystick (aimX, aimY) is in SCREEN coords. +X = right, +Y = down.
 *   - Car forward direction in WORLD coords is `vectBodyToWorld((0,1), angle)`
 *     which equals `(-sin(angle), cos(angle))`. So angle = 0 means the
 *     car points DOWN on screen, angle = π means UP, angle = -π/2 means
 *     right, angle = +π/2 means left.
 *   - Therefore the angle whose forward matches a given (dirX, dirY) is
 *     `atan2(-dirX, dirY)`.
 */

/** Wrap an angle in radians to (-π, +π]. */
function wrapPi(a: number): number {
    let x = a;
    while (x > Math.PI) x -= 2 * Math.PI;
    while (x <= -Math.PI) x += 2 * Math.PI;
    return x;
}

export interface AbsoluteSteeringInput {
    /** Joystick aim X in screen coords, [-1, +1]. */
    aimX: number;
    /** Joystick aim Y in screen coords, [-1, +1] (positive = down). */
    aimY: number;
    /** Joystick push strength [0, 1]. */
    aimMagnitude: number;
    /** Car's current heading angle (radians). */
    carAngle: number;
    /**
     * How aggressively the steer ramps with heading delta. A value of N
     * means a |delta| of `1/N` radians (about `57/N` degrees) already
     * saturates the steer to ±1. 6 ≈ ~10° to full lock.
     */
    aggressiveness?: number;
}

export interface AbsoluteSteeringOutput {
    /** Steering scalar in [-1, +1]. 0 when no aim or pointing at the target. */
    steer: number;
    /** Throttle scalar in [0, 1]. Always equals aimMagnitude when non-zero. */
    throttle: number;
    /** Heading delta the car still needs to rotate (radians, -π..π). */
    deltaAngle: number;
}

const DEFAULT_AGGRESSIVENESS = 6;

export function computeAbsoluteSteering(input: AbsoluteSteeringInput): AbsoluteSteeringOutput {
    const mag = Math.max(0, Math.min(1, input.aimMagnitude));
    if (mag <= 0) {
        return { steer: 0, throttle: 0, deltaAngle: 0 };
    }
    // Target heading whose forward = (aimX, aimY) in screen coords.
    const targetAngle = Math.atan2(-input.aimX, input.aimY);
    const delta = wrapPi(targetAngle - input.carAngle);
    const k = input.aggressiveness ?? DEFAULT_AGGRESSIVENESS;
    const raw = delta * k;
    const steer = raw < -1 ? -1 : raw > 1 ? 1 : raw;
    return { steer, throttle: mag, deltaAngle: delta };
}
