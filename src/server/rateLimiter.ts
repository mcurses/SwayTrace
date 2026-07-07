/**
 * E58.2 — token-bucket rate limiting for casual-abuse hardening. Pure
 * (clock injected); the server keys buckets by IP / connection.
 *
 * Buckets refill continuously: capacity = burst headroom, refillPerSec
 * = sustained budget. Idle buckets are pruned so a scan of many IPs
 * can't grow memory unboundedly.
 */

interface Bucket {
    tokens: number;
    lastRefillMs: number;
}

export class RateLimiter {
    private buckets = new Map<string, Bucket>();

    constructor(
        private readonly capacity: number,
        private readonly refillPerSec: number,
        private readonly maxBuckets: number = 10_000,
    ) {}

    /** Take one token; false = rate limited. */
    allow(key: string, nowMs: number): boolean {
        let b = this.buckets.get(key);
        if (!b) {
            if (this.buckets.size >= this.maxBuckets) this.pruneIdle(nowMs);
            b = { tokens: this.capacity, lastRefillMs: nowMs };
            this.buckets.set(key, b);
        }
        const elapsedSec = Math.max(0, (nowMs - b.lastRefillMs) / 1000);
        b.tokens = Math.min(this.capacity, b.tokens + elapsedSec * this.refillPerSec);
        b.lastRefillMs = nowMs;
        if (b.tokens < 1) return false;
        b.tokens -= 1;
        return true;
    }

    /** Drop buckets that have fully refilled (nothing to remember). */
    private pruneIdle(nowMs: number): void {
        for (const [key, b] of this.buckets) {
            const elapsedSec = (nowMs - b.lastRefillMs) / 1000;
            if (b.tokens + elapsedSec * this.refillPerSec >= this.capacity) {
                this.buckets.delete(key);
            }
        }
    }

    /** Test/diag helper. */
    size(): number {
        return this.buckets.size;
    }
}
