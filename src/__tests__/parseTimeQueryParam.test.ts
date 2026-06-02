import { describe, expect, it } from '@jest/globals';
import { parseTimeQueryParam } from '../runtime/parseTimeQueryParam';

describe('parseTimeQueryParam (P099)', () => {
    it('returns null for null / empty', () => {
        expect(parseTimeQueryParam(null)).toBeNull();
        expect(parseTimeQueryParam('')).toBeNull();
    });

    it('returns null for non-numeric', () => {
        expect(parseTimeQueryParam('noon')).toBeNull();
        expect(parseTimeQueryParam('12:00')).toBeNull();
        expect(parseTimeQueryParam('abc')).toBeNull();
    });

    it('parses HHMM into [0,1)', () => {
        expect(parseTimeQueryParam('0')).toBe(0);
        expect(parseTimeQueryParam('0000')).toBe(0);
        expect(parseTimeQueryParam('1200')).toBeCloseTo(0.5, 5);
        expect(parseTimeQueryParam('1300')).toBeCloseTo(13 / 24, 5);
        expect(parseTimeQueryParam('1430')).toBeCloseTo((14 * 60 + 30) / 1440, 5);
        expect(parseTimeQueryParam('2359')).toBeCloseTo((23 * 60 + 59) / 1440, 5);
    });

    it('accepts 3-digit shorthand (HMM)', () => {
        expect(parseTimeQueryParam('930')).toBeCloseTo((9 * 60 + 30) / 1440, 5);
        expect(parseTimeQueryParam('600')).toBeCloseTo(0.25, 5);
    });

    it('rejects out-of-range hours / minutes', () => {
        expect(parseTimeQueryParam('2400')).toBeNull();
        expect(parseTimeQueryParam('1260')).toBeNull(); // 60 minutes
        expect(parseTimeQueryParam('9999')).toBeNull();
        expect(parseTimeQueryParam('-100')).toBeNull();
    });
});
