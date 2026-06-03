import { describe, expect, it } from '@jest/globals';
import { arcWalkFromSample } from '../LayerChunker';

// Build a closed circle of radius R centred at (cx, cy) sampled
// uniformly by arc length.
function buildCircleSamples(cx: number, cy: number, R: number, n: number) {
    const samples = [];
    for (let i = 0; i < n; i++) {
        const theta = (i / n) * Math.PI * 2;
        samples.push({
            x: cx + R * Math.cos(theta),
            y: cy + R * Math.sin(theta),
            t: 0,
            sFrac: i / n,
        });
    }
    return samples;
}

describe('arcWalkFromSample (E41.1)', () => {
    // R=100 circle, 100 samples → spacing = 2πR / 100 ≈ 6.28 units.
    const R = 100;
    const n = 100;
    const samples = buildCircleSamples(0, 0, R, n);
    const spacing = (2 * Math.PI * R) / n;

    it('walking by 0 returns the starting sample XY', () => {
        const r = arcWalkFromSample(samples, 10, 0, spacing);
        expect(Math.abs(r.x - samples[10].x)).toBeLessThan(0.5);
        expect(Math.abs(r.y - samples[10].y)).toBeLessThan(0.5);
    });

    it('walking by exactly sampleSpacing lands on the next sample', () => {
        const r = arcWalkFromSample(samples, 10, spacing, spacing);
        expect(Math.abs(r.x - samples[11].x)).toBeLessThan(0.5);
        expect(Math.abs(r.y - samples[11].y)).toBeLessThan(0.5);
    });

    it('walking by a quarter-circle on R=100 lands at the expected angular offset', () => {
        // Start at sample 0 (theta=0, on +x axis).
        // Walk arc-length = πR/2 = quarter circle → theta = π/2 = +y axis.
        const r = arcWalkFromSample(samples, 0, (Math.PI * R) / 2, spacing);
        // Expected XY: (0, R) approximately. Linear interp between
        // bracketing samples on a circle UNDER-approximates the curve,
        // so allow a wider tolerance (chord-vs-arc gap on dense
        // sampling is small but non-zero).
        expect(Math.abs(r.x - 0)).toBeLessThan(1.0);
        expect(Math.abs(r.y - R)).toBeLessThan(1.0);
    });

    it('tangent at the walked XY is perpendicular to the radius', () => {
        // At sample 0 (+x axis), tangent should point in +y direction.
        const r = arcWalkFromSample(samples, 0, 0, spacing);
        // Tangent ⊥ radius: tangent · radial ≈ 0. Radial at (R, 0) is (1, 0).
        const radialDot = r.tangent.tx * 1 + r.tangent.ty * 0;
        expect(Math.abs(radialDot)).toBeLessThan(0.1);
        // tangent magnitude is normalised
        expect(Math.abs(Math.hypot(r.tangent.tx, r.tangent.ty) - 1)).toBeLessThan(0.01);
    });

    it('negative deltaArc walks backward', () => {
        const r = arcWalkFromSample(samples, 10, -spacing, spacing);
        expect(Math.abs(r.x - samples[9].x)).toBeLessThan(0.5);
        expect(Math.abs(r.y - samples[9].y)).toBeLessThan(0.5);
    });

    it('wraps past sample[N-1] back to sample[0]', () => {
        // Walking forward from sample[n-1] by spacing should land at sample[0].
        const r = arcWalkFromSample(samples, n - 1, spacing, spacing);
        expect(Math.abs(r.x - samples[0].x)).toBeLessThan(0.5);
        expect(Math.abs(r.y - samples[0].y)).toBeLessThan(0.5);
    });

    it('wraps past sample[0] backward to sample[N-1]', () => {
        const r = arcWalkFromSample(samples, 0, -spacing, spacing);
        expect(Math.abs(r.x - samples[n - 1].x)).toBeLessThan(0.5);
        expect(Math.abs(r.y - samples[n - 1].y)).toBeLessThan(0.5);
    });

    it('handles fractional walks (linear interpolation between samples)', () => {
        // Walk by half a sample spacing → midpoint between two samples
        const r = arcWalkFromSample(samples, 10, spacing / 2, spacing);
        const midX = (samples[10].x + samples[11].x) / 2;
        const midY = (samples[10].y + samples[11].y) / 2;
        expect(Math.abs(r.x - midX)).toBeLessThan(0.5);
        expect(Math.abs(r.y - midY)).toBeLessThan(0.5);
    });
});
