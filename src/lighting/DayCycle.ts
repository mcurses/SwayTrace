/**
 * E21 — Day-cycle helpers. Maps a normalized time-of-day t ∈ [0, 1) onto
 *   - a shadow direction (`angle`, degrees) and `elevation` for the
 *     existing shadow projection in WorldRenderer
 *   - an atmospheric tint (rgba) painted as a fullscreen overlay after
 *     the world is composited, so sunset reads as orange + horizon glow
 *     and night reads as a cool blue
 *
 * t convention: 0.0 = midnight, 0.25 = sunrise, 0.5 = noon, 0.75 = sunset.
 * One day = 120 seconds of wall time (DAY_DURATION_MS).
 */

export const DAY_DURATION_MS = 300_000;

export type Light = { angle: number; elevation: number };
export type AtmosphereTint = { r: number; g: number; b: number; a: number };

/**
 * Sun arc + elevation. Elevation peaks at noon (sin curve), bottoms at
 * midnight; clamped to a minimum so shadows aren't infinitely long at
 * the horizon (matches lightStore's clamp). When the sun is below the
 * horizon (sin < 0) we drop to a soft "moonlight" elevation so night
 * shadows stay subtle without going pitch black.
 */
export function lightForTime(t: number): Light {
    const tt = ((t % 1) + 1) % 1; // wrap into [0, 1)
    // Shadow angle: sweep a full 360° per day. 0° = north in our
    // sin/-cos shadow convention; offset so sunrise (t=0.25) puts the
    // sun in the east (shadow pointing west = angle 270°).
    const angle = (tt * 360 + 90) % 360;
    // Sun height in [-1, 1] (negative = below horizon).
    const sunHeight = Math.sin(tt * Math.PI * 2 - Math.PI / 2);
    // Smooth blend between day-curve elevation and moonlight elevation
    // across the horizon, so shadow length doesn't snap at sunrise /
    // sunset. dayWeight is 0 when sun is well below horizon, 1 when
    // well above, with a smoothstep across the twilight band.
    const TWILIGHT_HALF_WIDTH = 0.3; // in sunHeight units
    const u = (sunHeight + TWILIGHT_HALF_WIDTH) / (2 * TWILIGHT_HALF_WIDTH);
    const uClamped = Math.max(0, Math.min(1, u));
    const dayWeight = uClamped * uClamped * (3 - 2 * uClamped); // smoothstep
    // Cap noon elevation well below vertical so midday shadows stay
    // visible — at the artstyle scale a sun directly overhead reads as
    // "no shadow at all", which feels wrong even at peak day. The floor
    // (0.12) keeps morning/evening shadows long without going infinite.
    const dayElev = 0.12 + Math.max(0, sunHeight) * 0.5; // 0.12..0.62
    const moonElev = 0.35;
    const elevation = moonElev + (dayElev - moonElev) * dayWeight;
    return { angle, elevation };
}

/**
 * Atmospheric tint colour stops keyed to t. Painted as a multiply
 * overlay after the world is composited — a white tint (255,255,255)
 * is a no-op; warmer / cooler colours push the world toward sunset
 * orange or midnight blue.
 *
 * The alpha channel sets overall intensity (how strongly the tint
 * affects the scene). Noon = nearly transparent, midnight/horizon =
 * stronger.
 */
export function atmosphereForTime(t: number): AtmosphereTint {
    const tt = ((t % 1) + 1) % 1;
    // Keyframes (t → { r, g, b, a }). Linear interpolation between them.
    // r/g/b are the multiply colour; a is the blend strength.
    const stops: Array<{ t: number; r: number; g: number; b: number; a: number }> = [
        { t: 0.00, r: 80,  g: 100, b: 200, a: 0.55 },   // midnight — cool blue
        { t: 0.20, r: 180, g: 130, b: 150, a: 0.45 },   // pre-dawn — purplish
        { t: 0.25, r: 255, g: 170, b: 140, a: 0.35 },   // sunrise — peach
        { t: 0.32, r: 255, g: 220, b: 200, a: 0.15 },   // morning — soft warm
        { t: 0.50, r: 255, g: 250, b: 240, a: 0.00 },   // noon — neutral
        { t: 0.68, r: 255, g: 220, b: 190, a: 0.12 },   // afternoon — soft warm
        { t: 0.75, r: 255, g: 150, b: 100, a: 0.40 },   // sunset — orange
        { t: 0.82, r: 200, g: 100, b: 130, a: 0.50 },   // dusk — red-purple
        { t: 1.00, r: 80,  g: 100, b: 200, a: 0.55 },   // midnight again
    ];
    // Find bracketing stops.
    let i = 0;
    while (i < stops.length - 1 && stops[i + 1].t <= tt) i++;
    const a = stops[i];
    const b = stops[Math.min(i + 1, stops.length - 1)];
    const span = b.t - a.t;
    const u = span <= 0 ? 0 : (tt - a.t) / span;
    return {
        r: a.r + (b.r - a.r) * u,
        g: a.g + (b.g - a.g) * u,
        b: a.b + (b.b - a.b) * u,
        a: a.a + (b.a - a.a) * u,
    };
}

/**
 * Shadow-strength modifier per time-of-day. Day shadows full strength;
 * night shadows softened so the moonlight feel isn't dominated by the
 * same harsh casts as midday. Multiplies the renderer's base alpha.
 */
export function shadowStrengthForTime(t: number): number {
    const tt = ((t % 1) + 1) % 1;
    const sunHeight = Math.sin(tt * Math.PI * 2 - Math.PI / 2);
    if (sunHeight > 0) return 1.0;                   // day — full
    return 0.45 + Math.max(0, sunHeight + 0.5) * 0.55; // night — 0.45..1.0
}

/** Advance time by `dtMs` and return the new t. */
export function advanceTime(t: number, dtMs: number): number {
    // Guard NaN / Infinity from a bad step (e.g. a debugger pause + huge
    // dtMs spike, or an external caller passing junk). Without this the
    // % 1 returns NaN which propagates into the light/atmosphere
    // computations and renders break silently.
    if (!Number.isFinite(t) || !Number.isFinite(dtMs)) return 0;
    return ((t + dtMs / DAY_DURATION_MS) % 1 + 1) % 1;
}
