import { describe, expect, it } from '@jest/globals';
import { RateLimiter } from '../rateLimiter';

describe('RateLimiter (E58.2)', () => {
    it('allows a burst up to capacity, then limits', () => {
        const rl = new RateLimiter(5, 1);
        for (let i = 0; i < 5; i++) expect(rl.allow('ip1', 1000)).toBe(true);
        expect(rl.allow('ip1', 1000)).toBe(false);
    });

    it('refills continuously at refillPerSec', () => {
        const rl = new RateLimiter(5, 2); // 2 tokens/sec
        for (let i = 0; i < 5; i++) rl.allow('ip1', 1000);
        expect(rl.allow('ip1', 1000)).toBe(false);
        expect(rl.allow('ip1', 1500)).toBe(true);  // +1 token after 0.5 s
        expect(rl.allow('ip1', 1500)).toBe(false);
        expect(rl.allow('ip1', 3000)).toBe(true);  // refilled again
    });

    it('keys are independent', () => {
        const rl = new RateLimiter(1, 0.001);
        expect(rl.allow('a', 1000)).toBe(true);
        expect(rl.allow('a', 1000)).toBe(false);
        expect(rl.allow('b', 1000)).toBe(true);
    });

    it('never exceeds capacity after long idle', () => {
        const rl = new RateLimiter(3, 100);
        rl.allow('ip1', 0);
        for (let i = 0; i < 3; i++) expect(rl.allow('ip1', 60_000)).toBe(true);
        expect(rl.allow('ip1', 60_000)).toBe(false);
    });

    it('prunes idle buckets instead of growing unboundedly', () => {
        const rl = new RateLimiter(2, 10, 100);
        for (let i = 0; i < 100; i++) rl.allow(`ip${i}`, 1000);
        expect(rl.size()).toBe(100);
        // All refill within a second; the next new key triggers a prune.
        rl.allow('fresh', 5000);
        expect(rl.size()).toBeLessThan(100);
    });
});
