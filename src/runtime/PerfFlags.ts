/**
 * E42.7 — coarse perf knob for low-end mobile devices.
 *
 * `?mobile-perf=low` URL flag enables LOW_PERF mode. Effects:
 *   - Skip the lighting bake (no street-lamp halos at night)
 *   - Skip street-lamp shadows
 *   - Other tunable items wire to `isLowPerfMobile()` as the
 *     bottlenecks surface.
 *
 * Cached on first call so repeated checks in the render loop are
 * a single read.
 */

let cached: boolean | null = null;

export function isLowPerfMobile(): boolean {
    if (cached !== null) return cached;
    if (typeof window === 'undefined') {
        cached = false;
        return false;
    }
    try {
        const params = new URLSearchParams(window.location.search);
        cached = params.get('mobile-perf') === 'low';
    } catch {
        cached = false;
    }
    return cached;
}

/** Test-only — clears cached value so each test sees a fresh detect. */
export function _resetPerfFlagsCacheForTests(): void {
    cached = null;
}
