import { describe, expect, test } from '@jest/globals';
import { detectCoarsePointer, detectTouchDevice } from '../MobileEnv';

describe('detectCoarsePointer', () => {
    test('true when matchMedia(pointer: coarse) matches', () => {
        const env = { matchMedia: (_q: string) => ({ matches: true }) };
        expect(detectCoarsePointer(env)).toBe(true);
    });

    test('false when matchMedia returns no match and no touch points', () => {
        const env = { matchMedia: () => ({ matches: false }), maxTouchPoints: 0 };
        expect(detectCoarsePointer(env)).toBe(false);
    });

    test('falls back to maxTouchPoints when matchMedia unavailable', () => {
        expect(detectCoarsePointer({ matchMedia: null, maxTouchPoints: 5 })).toBe(true);
        expect(detectCoarsePointer({ matchMedia: null, maxTouchPoints: 0 })).toBe(false);
    });

    test('falls back to maxTouchPoints when matchMedia throws', () => {
        const env = {
            matchMedia: () => { throw new Error('boom'); },
            maxTouchPoints: 3,
        };
        expect(detectCoarsePointer(env)).toBe(true);
    });
});

describe('detectTouchDevice', () => {
    test('?mobile=1 forces true even on a fine-pointer environment', () => {
        const env = {
            matchMedia: () => ({ matches: false }),
            maxTouchPoints: 0,
            search: '?mobile=1',
        };
        expect(detectTouchDevice(env)).toBe(true);
    });

    test('?mobile=0 or missing → falls back to coarse-pointer detection', () => {
        const env = {
            matchMedia: () => ({ matches: false }),
            search: '?mobile=0',
        };
        expect(detectTouchDevice(env)).toBe(false);
    });

    test('coarse pointer → true even without URL override', () => {
        const env = {
            matchMedia: () => ({ matches: true }),
            search: '',
        };
        expect(detectTouchDevice(env)).toBe(true);
    });

    test('fine pointer + no URL override → false', () => {
        const env = {
            matchMedia: () => ({ matches: false }),
            search: '',
        };
        expect(detectTouchDevice(env)).toBe(false);
    });

    test('other URL params do not trigger touch mode', () => {
        const env = {
            matchMedia: () => ({ matches: false }),
            search: '?debug=1&time=1200',
        };
        expect(detectTouchDevice(env)).toBe(false);
    });
});
