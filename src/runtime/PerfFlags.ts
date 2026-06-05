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
}
