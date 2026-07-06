import { describe, expect, it } from '@jest/globals';
import { AdaptiveInterpDelay, INTERP_DELAY_DEFAULT_MS, INTERP_DELAY_MIN_MS, INTERP_DELAY_MAX_MS } from '../AdaptiveInterpDelay';

describe('AdaptiveInterpDelay (E52.4)', () => {
    it('returns the default with no samples', () => {
        const d = new AdaptiveInterpDelay();
        expect(d.currentDelayMs()).toBe(INTERP_DELAY_DEFAULT_MS);
    });

    it('adapts to 2× the p90 inter-snapshot gap', () => {
        const d = new AdaptiveInterpDelay();
        for (let i = 0; i < 50; i++) d.recordGap(33); // steady 30 Hz
        expect(d.currentDelayMs()).toBe(66);
    });

    it('clamps to the minimum for very fast senders', () => {
        const d = new AdaptiveInterpDelay();
        for (let i = 0; i < 50; i++) d.recordGap(10);
        expect(d.currentDelayMs()).toBe(INTERP_DELAY_MIN_MS);
    });

    it('clamps to the maximum under heavy jitter', () => {
        const d = new AdaptiveInterpDelay();
        for (let i = 0; i < 50; i++) d.recordGap(500);
        expect(d.currentDelayMs()).toBe(INTERP_DELAY_MAX_MS);
    });

    it('rises when jitter spikes appear in the tail', () => {
        const d = new AdaptiveInterpDelay();
        for (let i = 0; i < 80; i++) d.recordGap(33);
        const before = d.currentDelayMs();
        for (let i = 0; i < 20; i++) d.recordGap(90); // 20% slow tail → p90 lands on it
        expect(d.currentDelayMs()).toBeGreaterThan(before);
    });

    it('ignores non-finite / non-positive gaps', () => {
        const d = new AdaptiveInterpDelay();
        d.recordGap(NaN);
        d.recordGap(-10);
        d.recordGap(0);
        expect(d.currentDelayMs()).toBe(INTERP_DELAY_DEFAULT_MS);
    });
});
