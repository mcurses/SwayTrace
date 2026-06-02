/**
 * P099 — `?time=HHMM` (or `HMM`) URL param: pin the day cycle to a
 * clock-time at startup. Returns t ∈ [0, 1) for valid input, null
 * otherwise. Lives in its own module so the test doesn't pull in
 * Game.ts → @mantine/core CSS (which jest's CJS transform chokes on).
 *
 *   ?time=0    / ?time=0000   → 00:00 (midnight, t=0)
 *   ?time=600  / ?time=0600   → 06:00 (sunrise)
 *   ?time=1200                → 12:00 (noon, t≈0.5)
 *   ?time=1300                → 13:00 (1 pm)
 *   ?time=1430                → 14:30
 *   ?time=2359                → 23:59
 *
 * Out-of-range values (negative, >2359, minutes ≥60, hours ≥24) and
 * unparseable strings return null so the caller can skip the override.
 */
export function parseTimeQueryParam(raw: string | null): number | null {
    if (!raw) return null;
    // Strict: only digits. parseInt('12:00') would silently return 12
    // (parsing the prefix) which is the wrong intent.
    if (!/^\d+$/.test(raw)) return null;
    const n = parseInt(raw, 10);
    if (!Number.isFinite(n) || n < 0 || n > 2359) return null;
    const hours = Math.floor(n / 100);
    const minutes = n % 100;
    if (hours > 23 || minutes > 59) return null;
    return (hours * 60 + minutes) / 1440;
}
