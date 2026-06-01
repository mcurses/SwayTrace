import { describe, expect, it } from '@jest/globals';
import { computeSidebarTabAfterToolChange } from '../react/sidebarTabPolicy';

describe('computeSidebarTabAfterToolChange (E33.3)', () => {
    it('jumps to Sprites when entering Decor', () => {
        const r = computeSidebarTabAfterToolChange('select', 'decor', 'inspector', 'inspector');
        expect(r.sidebarTabId).toBe('sprites');
        // Remembers where we came from for the round trip.
        expect(r.previousNonSpriteTab).toBe('inspector');
    });

    it('remembers a non-default tab when entering Decor', () => {
        const r = computeSidebarTabAfterToolChange('select', 'decor', 'track', 'track');
        expect(r.sidebarTabId).toBe('sprites');
        expect(r.previousNonSpriteTab).toBe('track');
    });

    it('restores previousNonSpriteTab when leaving Decor', () => {
        const r = computeSidebarTabAfterToolChange('decor', 'select', 'sprites', 'layers');
        expect(r.sidebarTabId).toBe('layers');
        // Not asked to update the memo on this transition.
        expect(r.previousNonSpriteTab).toBeUndefined();
    });

    it('does nothing for non-Decor tool transitions', () => {
        const r = computeSidebarTabAfterToolChange('select', 'pen', 'inspector', 'inspector');
        expect(r).toEqual({});
    });

    it('does nothing for Decor → Decor (no-op)', () => {
        const r = computeSidebarTabAfterToolChange('decor', 'decor', 'sprites', 'inspector');
        expect(r).toEqual({});
    });

    it('falls back to previousNonSpriteTab when current tab is already sprites', () => {
        // Edge case — sidebarTabId being 'sprites' before entering
        // Decor shouldn't happen (the Sprites tab is only added
        // when Decor IS active) but the function should still
        // produce a sensible memo. It uses the existing memo.
        const r = computeSidebarTabAfterToolChange('select', 'decor', 'sprites', 'layers');
        expect(r.sidebarTabId).toBe('sprites');
        expect(r.previousNonSpriteTab).toBe('layers');
    });
});
