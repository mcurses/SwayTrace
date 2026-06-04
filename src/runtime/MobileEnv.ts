/**
 * E42.1 — single source of truth for "is this a touch device" in play
 * mode. Cached on first call so the UI doesn't re-query the matchMedia
 * + maxTouchPoints heuristics every frame.
 *
 * Detection signals (in order of precedence):
 *   1. `?mobile=1` URL flag forces touch mode (DevTools / desktop QA)
 *   2. `matchMedia('(pointer: coarse)')` — the primary signal (true on
 *      phones / tablets, false on desktops with a mouse)
 *   3. `navigator.maxTouchPoints > 0` — secondary signal for cases
 *      where matchMedia is unavailable
 *
 * The pure detector function takes its env as input so it's testable
 * without jsdom; the public `isTouchDevice` / `isCoarsePointer` read
 * globals and memoise the result.
 */

export interface DetectEnv {
    matchMedia?: ((q: string) => { matches: boolean }) | null;
    maxTouchPoints?: number;
    search?: string;
}

export function detectCoarsePointer(env: DetectEnv): boolean {
    if (env.matchMedia) {
        try {
            return env.matchMedia('(pointer: coarse)').matches;
        } catch {
            // fall through
        }
    }
    return (env.maxTouchPoints ?? 0) > 0;
}

export function detectTouchDevice(env: DetectEnv): boolean {
    const search = env.search ?? '';
    if (search) {
        try {
            const params = new URLSearchParams(search);
            if (params.get('mobile') === '1') return true;
        } catch {
            // ignore
        }
    }
    return detectCoarsePointer(env);
}

function readEnv(): DetectEnv {
    const w: typeof window | undefined = typeof window !== 'undefined' ? window : undefined;
    const n: typeof navigator | undefined = typeof navigator !== 'undefined' ? navigator : undefined;
    return {
        matchMedia: w && typeof w.matchMedia === 'function' ? w.matchMedia.bind(w) : null,
        maxTouchPoints: n?.maxTouchPoints ?? 0,
        search: w?.location?.search ?? '',
    };
}

let cachedTouch: boolean | null = null;
let cachedCoarse: boolean | null = null;

export function isCoarsePointer(): boolean {
    if (cachedCoarse !== null) return cachedCoarse;
    cachedCoarse = detectCoarsePointer(readEnv());
    return cachedCoarse;
}

export function isTouchDevice(): boolean {
    if (cachedTouch !== null) return cachedTouch;
    cachedTouch = detectTouchDevice(readEnv());
    return cachedTouch;
}

/** Test-only — clears memoised cache so each test sees a fresh detect. */
export function _resetMobileEnvCacheForTests(): void {
    cachedTouch = null;
    cachedCoarse = null;
}
