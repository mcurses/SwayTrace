import { describe, expect, it } from '@jest/globals';
import { SPRITE_MANIFEST } from '../react/SpritePaletteReact';

describe('SpritePalette manifest', () => {
    it('lists at least one sprite with a non-empty src + label', () => {
        expect(SPRITE_MANIFEST.length).toBeGreaterThan(0);
        for (const entry of SPRITE_MANIFEST) {
            expect(entry.src.length).toBeGreaterThan(0);
            expect(entry.label.length).toBeGreaterThan(0);
            expect(entry.defaultScale).toBeGreaterThan(0);
        }
    });

    it('every src points at an assets/decor/ path', () => {
        for (const entry of SPRITE_MANIFEST) {
            expect(entry.src).toMatch(/^assets\/decor\//);
        }
    });
});
