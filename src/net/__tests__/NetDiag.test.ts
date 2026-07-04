import { describe, expect, it } from '@jest/globals';
import { DelayStats } from '../NetDiag';

describe('DelayStats (E52.1 — perceived remote-delay accumulator)', () => {
    it('starts empty', () => {
        const s = new DelayStats();
        expect(s.snapshot()).toEqual({ count: 0, meanMs: null, p90Ms: null, maxMs: null });
    });

    it('reports mean/p90/max over recorded samples', () => {
        const s = new DelayStats();
        for (let i = 1; i <= 10; i++) s.record(i * 10); // 10..100
        const snap = s.snapshot();
        expect(snap.count).toBe(10);
        expect(snap.meanMs).toBeCloseTo(55, 5);
        expect(snap.p90Ms).toBe(90); // 90th percentile of 10..100
        expect(snap.maxMs).toBe(100);
    });

    it('is bounded: keeps only the most recent windowSize samples', () => {
        const s = new DelayStats(100);
        for (let i = 0; i < 500; i++) s.record(1);
        for (let i = 0; i < 100; i++) s.record(201);
        const snap = s.snapshot();
        expect(snap.count).toBe(100);
        expect(snap.meanMs).toBe(201);
        expect(snap.maxMs).toBe(201);
    });

    it('ignores non-finite and negative samples', () => {
        const s = new DelayStats();
        s.record(NaN);
        s.record(Infinity);
        s.record(-5);
        s.record(40);
        expect(s.snapshot().count).toBe(1);
        expect(s.snapshot().maxMs).toBe(40);
    });

    it('reset clears everything', () => {
        const s = new DelayStats();
        s.record(10);
        s.reset();
        expect(s.snapshot().count).toBe(0);
    });
});
