import { describe, expect, it } from '@jest/globals';
import { parseCarPolicy, carForPolicy } from '../carPolicy';

describe('carPolicy (E55.1)', () => {
    it('parses any / missing / malformed as unconstrained', () => {
        expect(parseCarPolicy('any')).toEqual({ kind: 'any' });
        expect(parseCarPolicy(undefined)).toEqual({ kind: 'any' });
        expect(parseCarPolicy(null)).toEqual({ kind: 'any' });
        expect(parseCarPolicy('')).toEqual({ kind: 'any' });
        expect(parseCarPolicy('fixed:')).toEqual({ kind: 'any' });
        expect(parseCarPolicy('sometimes')).toEqual({ kind: 'any' });
    });

    it('parses fixed:<car>', () => {
        expect(parseCarPolicy('fixed:hoonivan')).toEqual({ kind: 'fixed', car: 'hoonivan' });
    });

    it('carForPolicy respects the lock and falls back to the own choice', () => {
        expect(carForPolicy('fixed:speedy', 'default')).toBe('speedy');
        expect(carForPolicy('any', 'default')).toBe('default');
        expect(carForPolicy(undefined, 'hoonicat')).toBe('hoonicat');
    });
});
