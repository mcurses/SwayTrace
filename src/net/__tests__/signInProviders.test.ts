/**
 * E65.6 — one place decides which sign-in buttons show, in which order,
 * with which label.
 */
import { describe, expect, it } from '@jest/globals';
import { providerLabel, signInProviders } from '../signInProviders';

describe('sign-in providers (E65.6)', () => {
    it('orders Discord, GitHub, Google, Apple whatever order the server lists them in', () => {
        expect(signInProviders(['apple', 'google', 'github', 'discord'])).toEqual(['discord', 'github', 'google', 'apple']);
        expect(signInProviders(['apple', 'discord'])).toEqual(['discord', 'apple']);
    });

    it('leaves out the dev-only fake provider and keeps an unknown one at the end', () => {
        expect(signInProviders(['fake', 'google'])).toEqual(['google']);
        expect(signInProviders(['zeta', 'github'])).toEqual(['github', 'zeta']);
        expect(signInProviders([])).toEqual([]);
    });

    it('labels each provider as its owner writes it', () => {
        expect(['discord', 'github', 'google', 'apple'].map(providerLabel)).toEqual(['Discord', 'GitHub', 'Google', 'Apple']);
        expect(providerLabel('zeta')).toBe('zeta');
    });
});
