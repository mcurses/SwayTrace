import { describe, expect, it } from '@jest/globals';
import { computeBackoffDelayMs, BACKOFF_BASE_MS, BACKOFF_CAP_MS } from '../ReconnectPolicy';

describe('computeBackoffDelayMs (E52.2 — reconnect backoff schedule)', () => {
    const noJitter = () => 0.5; // rand=0.5 → jitter factor 1.0

    it('doubles per attempt from the base', () => {
        expect(computeBackoffDelayMs(1, noJitter)).toBe(1000);
        expect(computeBackoffDelayMs(2, noJitter)).toBe(2000);
        expect(computeBackoffDelayMs(3, noJitter)).toBe(4000);
        expect(computeBackoffDelayMs(4, noJitter)).toBe(8000);
    });

    it('caps at BACKOFF_CAP_MS', () => {
        expect(computeBackoffDelayMs(10, noJitter)).toBe(BACKOFF_CAP_MS);
        expect(computeBackoffDelayMs(50, noJitter)).toBe(BACKOFF_CAP_MS);
    });

    it('applies ±20% jitter from the rand source', () => {
        expect(computeBackoffDelayMs(1, () => 0)).toBe(800);   // -20%
        expect(computeBackoffDelayMs(1, () => 1)).toBe(1200);  // +20%
    });

    it('treats attempt < 1 as attempt 1', () => {
        expect(computeBackoffDelayMs(0, noJitter)).toBe(BACKOFF_BASE_MS);
        expect(computeBackoffDelayMs(-3, noJitter)).toBe(BACKOFF_BASE_MS);
    });
});
