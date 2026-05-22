import { describe, expect, it } from '@jest/globals';
import { layerHue, layerStroke, layerFill, layerSwatch } from '../layerPalette';

describe('layerPalette', () => {
    it('returns distinct hues for layers 0–5', () => {
        const hues = [0, 1, 2, 3, 4, 5].map(layerHue);
        const unique = new Set(hues);
        expect(unique.size).toBe(hues.length);
    });

    it('returns the same hue for the same layer (stable)', () => {
        expect(layerHue(2)).toBe(layerHue(2));
    });

    it('formats stroke / fill / swatch as valid hsla()/hsl() css', () => {
        expect(layerStroke(1)).toMatch(/^hsla\(\d+, 80%, 60%, [\d.]+\)$/);
        expect(layerFill(1)).toMatch(/^hsla\(\d+, 80%, 50%, [\d.]+\)$/);
        expect(layerSwatch(1)).toMatch(/^hsl\(\d+, 80%, 55%\)$/);
    });
});
