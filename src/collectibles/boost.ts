/**
 * E21.4 — Collectible boost impulse. Pure function on velocity:
 * adds `impulse` units/sec along the car's CURRENT velocity direction
 * (or along `angle` if stationary). Pickup during an active boost
 * just adds another impulse — stacking is implicit.
 *
 * No explicit timer / cap-lift: the physics system has no hard max-
 * speed cap (Car.update). Top speed emerges from engine force balancing
 * drag (linear + quadratic), so adding velocity above equilibrium
 * decays back exponentially via the drag terms — which is exactly the
 * "fast early, slow late" 5s falloff the user asked for.
 */

import Vector from "../utils/Vector";

export const COLLECTIBLE_BOOST_IMPULSE = 10;

/**
 * Returns the post-boost velocity vector. Pure — does not mutate the
 * input. Caller assigns the result to `car.velocity`.
 *
 * If `currentVelocity` is essentially zero (|v| < 0.01), the impulse
 * is applied along `fallbackAngle` (the car's heading).
 */
export function applyBoostImpulse(
    currentVelocity: Vector,
    fallbackAngle: number,
    impulse: number = COLLECTIBLE_BOOST_IMPULSE,
): Vector {
    const mag = currentVelocity.mag();
    let dirX: number;
    let dirY: number;
    if (mag > 0.01) {
        dirX = currentVelocity.x / mag;
        dirY = currentVelocity.y / mag;
    } else {
        dirX = Math.cos(fallbackAngle);
        dirY = Math.sin(fallbackAngle);
    }
    return new Vector(
        currentVelocity.x + dirX * impulse,
        currentVelocity.y + dirY * impulse,
    );
}
