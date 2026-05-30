import { describe, expect, test } from '@jest/globals';
import { spawnCollectible, CenterlineForSpawn, SAFETY_MARGIN } from "../spawn";

/**
 * Synthetic straight centerline along +X, constant width.
 * Sample at (0,0), (50,0), (100,0), ..., (1000,0).
 * widthSeries entries are unitless multipliers (production: ~1.0).
 */
function straightCenterline(halfWidth = 40, widthMult = 1): CenterlineForSpawn {
    const samples: { x: number; y: number }[] = [];
    const widthSeries: number[] = [];
    for (let i = 0; i <= 20; i++) {
        samples.push({ x: i * 50, y: 0 });
        widthSeries.push(widthMult);
    }
    return { samples, widthSeries, halfWidth };
}

describe("spawnCollectible", () => {
    test("same seed produces same xy", () => {
        const c = straightCenterline();
        const a = spawnCollectible(12345, c);
        const b = spawnCollectible(12345, c);
        expect(a.x).toBeCloseTo(b.x, 6);
        expect(a.y).toBeCloseTo(b.y, 6);
    });

    test("different seeds usually produce different xy", () => {
        const c = straightCenterline();
        const a = spawnCollectible(1, c);
        const b = spawnCollectible(2, c);
        // Both axes shouldn't be identical (extremely unlikely with two seeds).
        expect(a.x === b.x && a.y === b.y).toBe(false);
    });

    test("spawn point sits inside the road (lateral offset clamped to halfWidth - margin)", () => {
        const c = straightCenterline(40); // halfWidth=40, multiplier defaults to 1
        // Straight along +X means the centerline normal is along ±Y.
        // The spawn's y coord IS the lateral offset for this centerline.
        for (let seed = 1; seed < 100; seed++) {
            const p = spawnCollectible(seed, c);
            expect(Math.abs(p.y)).toBeLessThanOrEqual(40 - SAFETY_MARGIN + 1e-6);
        }
    });

    test("P067 — widthSeries entries are multipliers, not absolute widths", () => {
        // Production: halfWidth = defaultWidth/2 * EDITOR_TO_WORLD_SCALE,
        // widthSeries[i] is a unitless multiplier (~1.0). Local half-width
        // at sample i should be halfWidth * widthSeries[i].
        const c = straightCenterline(360, 1.0); // 360 = 120/2 * 6 (production-ish)
        for (let seed = 1; seed < 100; seed++) {
            const p = spawnCollectible(seed, c);
            // Expect lateral within ±(360 - 20) = ±340
            expect(Math.abs(p.y)).toBeLessThanOrEqual(340 + 1e-6);
        }
    });

    test("P067 — narrowed sample (multiplier 0.5) shrinks the spawn band proportionally", () => {
        const c = straightCenterline(360, 0.5);
        // localHalf = 360 * 0.5 = 180, usable = 180 - 20 = 160
        for (let seed = 1; seed < 100; seed++) {
            const p = spawnCollectible(seed, c);
            expect(Math.abs(p.y)).toBeLessThanOrEqual(160 + 1e-6);
        }
    });

    test("P068 — center-biased: most spawns sit near the centerline, not at the wall", () => {
        const c = straightCenterline(360, 1.0);
        // usable = 340; "inner half" = ±170, "outer half" = ±170..340
        let inner = 0, outer = 0;
        const N = 2000;
        for (let seed = 1; seed <= N; seed++) {
            const p = spawnCollectible(seed, c);
            if (Math.abs(p.y) <= 170) inner++; else outer++;
        }
        // Triangular distribution: P(|x| ≤ 0.5) = 0.75. So inner should
        // be ~75% — well above the uniform 50%.
        const innerFrac = inner / N;
        expect(innerFrac).toBeGreaterThan(0.65);
        expect(innerFrac).toBeLessThan(0.85);
    });

    test("spawn x sits within the centerline span (no extrapolation past ends)", () => {
        const c = straightCenterline();
        const minX = c.samples[0].x;
        const maxX = c.samples[c.samples.length - 1].x;
        for (let seed = 1; seed < 100; seed++) {
            const p = spawnCollectible(seed, c);
            expect(p.x).toBeGreaterThanOrEqual(minX - 1e-6);
            expect(p.x).toBeLessThanOrEqual(maxX + 1e-6);
        }
    });

    test("layer is 0 in v1", () => {
        const c = straightCenterline();
        const p = spawnCollectible(42, c);
        expect(p.layer).toBe(0);
    });

    test("single-sample centerline returns the sample point unmoved", () => {
        const c: CenterlineForSpawn = {
            samples: [{ x: 100, y: 200 }],
            widthSeries: [80],
            halfWidth: 40,
        };
        const p = spawnCollectible(7, c);
        expect(p.x).toBe(100);
        expect(p.y).toBe(200);
        expect(p.layer).toBe(0);
    });

    test("empty centerline returns origin (degenerate but never crashes)", () => {
        const c: CenterlineForSpawn = { samples: [], widthSeries: [], halfWidth: 40 };
        const p = spawnCollectible(7, c);
        expect(p.x).toBe(0);
        expect(p.y).toBe(0);
        expect(p.layer).toBe(0);
    });
});
