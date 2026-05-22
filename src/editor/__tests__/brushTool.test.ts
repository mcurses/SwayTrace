import { describe, expect, it } from '@jest/globals';
import { computeBrushStamps, stampsToDecorations, BrushSettings } from '../brushTool';

const settings = (overrides: Partial<BrushSettings> = {}): BrushSettings => ({
    spacing: 10, scaleJitter: 0, rotationJitter: 0, aboveLayer: 1, baseScale: 1,
    ...overrides,
});

describe('computeBrushStamps', () => {
    it('places one stamp at the start of the path', () => {
        const r = computeBrushStamps([{ x: 0, y: 0 }], settings());
        expect(r).toHaveLength(1);
        expect(r[0]).toMatchObject({ x: 0, y: 0 });
    });

    it('spaces stamps along a straight drag at the configured spacing', () => {
        const path = [{ x: 0, y: 0 }, { x: 100, y: 0 }];
        const r = computeBrushStamps(path, settings({ spacing: 25 }));
        // One at start (0), then at 25/50/75/100 = 5 total.
        expect(r.length).toBeGreaterThanOrEqual(4);
        const dx = r[1].x - r[0].x;
        expect(dx).toBeCloseTo(25, 3);
    });

    it('applies scale jitter within ±jitter range', () => {
        let i = 0;
        const fakeRand = () => [0, 0.5, 1][i++ % 3]; // -1, 0, +1
        const r = computeBrushStamps([{ x: 0, y: 0 }, { x: 50, y: 0 }],
            settings({ scaleJitter: 0.3, baseScale: 2 }), fakeRand);
        for (const s of r) {
            expect(s.scale).toBeGreaterThanOrEqual(2 * 0.7 - 0.01);
            expect(s.scale).toBeLessThanOrEqual(2 * 1.3 + 0.01);
        }
    });

    it('applies rotation jitter within ±jitter range', () => {
        const r = computeBrushStamps([{ x: 0, y: 0 }, { x: 50, y: 0 }],
            settings({ rotationJitter: 0.5 }));
        for (const s of r) {
            expect(Math.abs(s.rotation)).toBeLessThanOrEqual(0.5);
        }
    });

    it('returns empty when spacing is zero', () => {
        expect(computeBrushStamps([{ x: 0, y: 0 }], settings({ spacing: 0 }))).toEqual([]);
    });
});

describe('stampsToDecorations', () => {
    it('produces one decoration per stamp with the supplied sprite + layer', () => {
        const stamps = [
            { x: 0, y: 0, scale: 1, rotation: 0 },
            { x: 10, y: 0, scale: 1.1, rotation: 0.1 },
        ];
        const decs = stampsToDecorations(stamps, 'palm.svg', 3);
        expect(decs).toHaveLength(2);
        expect(decs[0].sprite).toBe('palm.svg');
        expect(decs[0].aboveLayer).toBe(3);
        expect(decs[1].rotation).toBeCloseTo(0.1);
    });
});
