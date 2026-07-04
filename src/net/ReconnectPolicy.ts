/**
 * E52.2 — reconnect backoff schedule: 1 s → 2 s → 4 s → … capped at
 * 30 s, ±20% jitter so a room of clients doesn't stampede the server
 * after a restart. Pure; the rand source is injected for tests.
 */

export const BACKOFF_BASE_MS = 1000;
export const BACKOFF_CAP_MS = 30_000;
const JITTER_FRACTION = 0.2;

export function computeBackoffDelayMs(attempt: number, rand: () => number = Math.random): number {
    const n = Math.max(1, Math.floor(attempt));
    const raw = Math.min(BACKOFF_CAP_MS, BACKOFF_BASE_MS * Math.pow(2, n - 1));
    // rand() in [0,1] → jitter factor in [1-J, 1+J]
    const jitter = 1 + JITTER_FRACTION * (2 * rand() - 1);
    return Math.round(raw * jitter);
}
