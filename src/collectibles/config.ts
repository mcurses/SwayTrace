/**
 * E21 — global feature flag for the collectibles + boost system.
 *
 * Set to `false` to disable orbs entirely (spawn, render, pickup,
 * burst, boost). Set to `true` to re-enable. All E21 code stays in
 * place; the flag short-circuits the wiring points in Game.ts so the
 * runtime never touches the controller, the renderer never gets a
 * collectibles list, and the network callbacks no-op.
 *
 * Per user request (2026-05-30): disabled — gameplay feel didn't
 * match the intent. Keep around for a possible later revisit.
 *
 * URL override: `?collectibles=1` flips this on at runtime (set by
 * the bootstrap below). Useful for testing the disabled-by-default
 * shape without flipping the constant.
 */

export let COLLECTIBLES_ENABLED = false;

if (typeof window !== 'undefined') {
    try {
        const p = new URLSearchParams(window.location.search);
        if (p.get('collectibles') === '1') {
            COLLECTIBLES_ENABLED = true;
        }
    } catch (_) { /* ignore */ }
}
