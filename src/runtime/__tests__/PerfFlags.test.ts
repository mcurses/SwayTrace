import { describe, expect, test, beforeEach } from '@jest/globals';
import { isLowPerfMobile, _resetPerfFlagsCacheForTests } from '../PerfFlags';

describe('isLowPerfMobile', () => {
    beforeEach(() => { _resetPerfFlagsCacheForTests(); });

    test('false when no window present', () => {
        const w = (globalThis as any).window;
        delete (globalThis as any).window;
        try {
            expect(isLowPerfMobile()).toBe(false);
        } finally {
            if (w !== undefined) (globalThis as any).window = w;
        }
    });

    test('true when ?mobile-perf=low is in the URL', () => {
        (globalThis as any).window = { location: { search: '?mobile-perf=low' } };
        _resetPerfFlagsCacheForTests();
        expect(isLowPerfMobile()).toBe(true);
    });

    test('false when ?mobile-perf has another value', () => {
        (globalThis as any).window = { location: { search: '?mobile-perf=high' } };
        _resetPerfFlagsCacheForTests();
        expect(isLowPerfMobile()).toBe(false);
    });

    test('caches result across calls', () => {
        (globalThis as any).window = { location: { search: '?mobile-perf=low' } };
        _resetPerfFlagsCacheForTests();
        expect(isLowPerfMobile()).toBe(true);
        (globalThis as any).window.location.search = '?mobile-perf=high';
        expect(isLowPerfMobile()).toBe(true);
    });
});
