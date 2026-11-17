/**
 * E64.4 — the first-visit "How to drive" card steps aside while the menu
 * is open and comes back when it closes.
 */
import { describe, expect, it } from '@jest/globals';
import { readFileSync } from 'fs';
import { join } from 'path';
import { controlsCardVisible } from '../controlsCard';

describe('controls card and the menu (E64.4)', () => {
    it('shows only when not dismissed, in play mode, and with the menu closed', () => {
        expect(controlsCardVisible({ open: true, inPlay: true, menuOpen: false })).toBe(true);
        expect(controlsCardVisible({ open: true, inPlay: true, menuOpen: true })).toBe(false);
        expect(controlsCardVisible({ open: false, inPlay: true, menuOpen: false })).toBe(false);
        expect(controlsCardVisible({ open: true, inPlay: false, menuOpen: false })).toBe(false);
    });

    it('the menu announces open and close, and the card listens', () => {
        const menu = readFileSync(join(__dirname, '..', 'MainMenu.tsx'), 'utf8');
        expect(menu).toMatch(/events\.emit\('ui:menuOpenChanged', \{ open: opened \}\)/);
        const card = readFileSync(join(__dirname, '..', 'components', 'ControlsCard.tsx'), 'utf8');
        expect(card).toMatch(/events\.on\('ui:menuOpenChanged'/);
        expect(card).toContain('controlsCardVisible(');
        const bus = readFileSync(join(__dirname, '..', '..', 'runtime', 'events', 'GameEvents.ts'), 'utf8');
        expect(bus).toMatch(/"ui:menuOpenChanged": \{ open: boolean \};/);
    });
});
