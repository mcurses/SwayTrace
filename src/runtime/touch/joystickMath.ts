/**
 * E42.3 — pure 2D vector math for the touch joystick. Pulled out of
 * the React component so it tests without a DOM and so the algorithm
 * can be swapped (e.g. exponential easing) without touching pointer
 * event plumbing.
 *
 * Coordinate convention: positive X is RIGHT, positive Y is DOWN
 * (screen coords). The joystick output mirrors this — `x = +0.5`
 * means "right half-strength". The InputController feeds `x` to
 * `analog.steer` directly (positive = right turn).
 *
 *   origin       — where the player put their thumb down
 *   current      — where their thumb is now
 *   maxRadius    — how far the stick can travel (px). Beyond this,
 *                  the stick clamps to the rim and `magnitude` is 1.
 */

export interface JoystickInput {
    originX: number;
    originY: number;
    currentX: number;
    currentY: number;
    maxRadius: number;
}

export interface JoystickOutput {
    /** Stick center X relative to origin, scaled to [-1, +1]. */
    x: number;
    /** Stick center Y relative to origin, scaled to [-1, +1]. */
    y: number;
    /** Distance from origin, scaled to [0, 1] (1 = at rim). */
    magnitude: number;
    /** Stick draw position X in screen coords (after clamping). */
    stickX: number;
    /** Stick draw position Y in screen coords (after clamping). */
    stickY: number;
}

export function computeJoystick(input: JoystickInput): JoystickOutput {
    const dx = input.currentX - input.originX;
    const dy = input.currentY - input.originY;
    const r = input.maxRadius > 0 ? input.maxRadius : 1;
    const dist = Math.hypot(dx, dy);
    const mag = Math.min(1, dist / r);
    if (dist === 0) {
        return {
            x: 0, y: 0, magnitude: 0,
            stickX: input.originX, stickY: input.originY,
        };
    }
    // Direction vector (unit).
    const ux = dx / dist;
    const uy = dy / dist;
    // Stick draw position clamps to the rim, but the normalized output
    // also tops out at magnitude 1.
    const drawDist = Math.min(dist, r);
    return {
        x: ux * mag,
        y: uy * mag,
        magnitude: mag,
        stickX: input.originX + ux * drawDist,
        stickY: input.originY + uy * drawDist,
    };
}

/**
 * Apply a circular dead-zone so tiny thumb tremor doesn't twitch the
 * steering. Below `deadZone` the output is zero; above, it rescales
 * the remaining range to [0, 1] so the full input space is still
 * available.
 */
export function applyDeadZone(out: JoystickOutput, deadZone: number): JoystickOutput {
    if (out.magnitude <= deadZone) {
        return { ...out, x: 0, y: 0, magnitude: 0 };
    }
    const rescaled = (out.magnitude - deadZone) / (1 - deadZone);
    const ux = out.x / out.magnitude;
    const uy = out.y / out.magnitude;
    return {
        ...out,
        x: ux * rescaled,
        y: uy * rescaled,
        magnitude: rescaled,
    };
}
