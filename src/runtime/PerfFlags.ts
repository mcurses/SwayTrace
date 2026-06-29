/**
 * E42.7 — coarse perf knob for low-end mobile devices.
 *
 * P120 — auto-enables on touch devices (was opt-in only via
 * `?mobile-perf=low`). Reduced from "skip everything" to "skip the
 * per-frame allocator-heavy stuff" per user direction:
 *   - SKIP sparks (700/frame avg, biggest GC pressure)
 *   - SKIP smoke (132/frame avg, also per-frame allocations)
 *   - KEEP lighting bake (one-time cost, no in-loop hit)
 *   - KEEP lamp shadows (core eye-candy)
 *
 * Auto-enable order:
 *   1. `?mobile-perf=high` (or `=off`) → explicitly disable, always.
 *   2. `?mobile-perf=low`              → explicitly enable, always.
 *   3. `isTouchDevice()`               → enable by default.
 *
 * Cached on first call so repeated checks in the render loop are
 * a single read.
 */
import { isTouchDevice } from './MobileEnv';

let cached: boolean | null = null;

export function isLowPerfMobile(): boolean {
    if (cached !== null) return cached;
    if (typeof window === 'undefined') {
        cached = false;
        return false;
    }
    try {
        const params = new URLSearchParams(window.location.search);
        const explicit = params.get('mobile-perf');
        if (explicit === 'high' || explicit === 'off') {
            cached = false;
            return false;
        }
        if (explicit === 'low') {
            cached = true;
            return true;
        }
    } catch {
        // ignore
    }
    cached = isTouchDevice();
    return cached;
}

/** Test-only — clears cached value so each test sees a fresh detect. */
export function _resetPerfFlagsCacheForTests(): void {
    cached = null;
    glCached = null;
}

// E44 — GL composite rollout flag. `?glcomposite=1` force-on,
// `?glcomposite=0` force-off (the escape hatch). S44.5 flipped the
// default to ON after the parity probe verified output (noon meanΔ ≤
// 0.001/channel, midnight ≤ 0.025) and the full probe suite passed
// with the chain forced on. WebGL2 support is still checked at
// runtime — unsupported environments and permanent context loss fall
// back to the Canvas2D path automatically (see CompositeRenderer).
let glCached: boolean | null = null;

export function isGLCompositeEnabled(): boolean {
    if (typeof window !== 'undefined') {
        // Runtime A/B override (P062/P064 precedent) — used by the
        // parity probe and live perf comparison. Checked before the
        // cache so it can flip mid-session.
        const override = (window as unknown as { __SWAYTRACE_GLCOMPOSITE__?: boolean }).__SWAYTRACE_GLCOMPOSITE__;
        if (typeof override === 'boolean') return override;
    }
    if (glCached !== null) return glCached;
    if (typeof window === 'undefined') {
        glCached = false;
        return false;
    }
    try {
        const params = new URLSearchParams(window.location.search);
        const explicit = params.get('glcomposite');
        if (explicit === '1') { glCached = true; return true; }
        if (explicit === '0') { glCached = false; return false; }
    } catch {
        // ignore
    }
    glCached = true; // S44.5 — default ON (parity-verified)
    return glCached;
}

/**
 * E51 — do mountains & props RECEIVE shadows (the extra per-layer blob-receiver
 * pass)? Runtime override `window.__SWAYTRACE_BLOB_SHADOWS__` (boolean, P062/P064
 * A/B precedent) wins — used by probe 33 and as a user escape hatch — else it's
 * on unless low-perf mobile (it's eye-candy with a modest per-layer cost).
 */
export function blobShadowReceiversEnabled(): boolean {
    if (typeof window !== 'undefined') {
        const override = (window as unknown as { __SWAYTRACE_BLOB_SHADOWS__?: boolean }).__SWAYTRACE_BLOB_SHADOWS__;
        if (typeof override === 'boolean') return override;
    }
    return !isLowPerfMobile();
}

/**
 * S44.2/S44.3 — pure routing decision for the GL composite chain.
 * S44.2 shipped day frames only; S44.3's framebuffer lit pass lifted
 * the night gate, so the chain now covers every frame when the flag is
 * on and WebGL2 works. `nightStrength` stays in the signature so a
 * future regression can re-gate without touching callers.
 */
export function shouldUseGLChain(input: { flagOn: boolean; supported: boolean; nightStrength: number }): boolean {
    return input.flagOn && input.supported;
}
