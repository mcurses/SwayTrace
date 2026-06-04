import { describe, expect, test } from '@jest/globals';
import { placeLampsAlongCenterline } from '../streetLamps';

// 500-unit straight along +x with constant width series + halfWidth 60.
function straightCenterline(length: number, dx = 5) {
    const samples: { x: number; y: number }[] = [];
    for (let i = 0; i * dx <= length; i++) {
        samples.push({ x: i * dx, y: 0 });
    }
    const widthSeries = samples.map(() => 1);
    const annotations = samples.map(() => ({ layer: 0 }));
    return { samples, widthSeries, halfWidth: 60, annotations };
}

describe('placeLampsAlongCenterline', () => {
    test('spacing — 500m straight @ 50m spacing → ~10 lamps', () => {
        const c = straightCenterline(500);
        const lamps = placeLampsAlongCenterline(c, { spacing: 50 });
        // 10 spacing slots [50, 100, …, 500]; 10 lamps
        expect(lamps.length).toBe(10);
    });

    test('alternating sides — successive lamps land on opposite y signs', () => {
        const c = straightCenterline(500);
        const lamps = placeLampsAlongCenterline(c, { spacing: 50 });
        for (let i = 1; i < lamps.length; i++) {
            const a = Math.sign(lamps[i - 1].y);
            const b = Math.sign(lamps[i].y);
            expect(a).not.toBe(0);
            expect(b).not.toBe(0);
            expect(a).not.toBe(b);
        }
    });

    test('lamp x lies near the centerline arc position', () => {
        const c = straightCenterline(500);
        const lamps = placeLampsAlongCenterline(c, { spacing: 50 });
        for (let i = 0; i < lamps.length; i++) {
            const expectedX = (i + 1) * 50;
            expect(lamps[i].x).toBeCloseTo(expectedX, 1);
        }
    });

    test('lamp y offset = halfWidth + edge margin, signed by side', () => {
        const c = straightCenterline(500);
        const lamps = placeLampsAlongCenterline(c, { spacing: 50, edgeMargin: 8 });
        const expectedAbs = c.halfWidth + 8;
        for (const lamp of lamps) {
            expect(Math.abs(lamp.y)).toBeCloseTo(expectedAbs, 2);
        }
    });

    test('layer = max(annotation.layer along covered arc) + 1', () => {
        const samples = [
            { x: 0, y: 0 }, { x: 100, y: 0 }, { x: 200, y: 0 },
            { x: 300, y: 0 }, { x: 400, y: 0 }, { x: 500, y: 0 },
        ];
        const annotations = samples.map((_, i) => ({ layer: i >= 4 ? 2 : 0 }));
        const widthSeries = samples.map(() => 1);
        const c = { samples, widthSeries, halfWidth: 60, annotations };
        const lamps = placeLampsAlongCenterline(c, { spacing: 100 });
        // P100 — roadLayer is the road plane the post stands on.
        // Sprite-z (= roadLayer + 1) is derived at the draw site.
        expect(lamps[0].roadLayer).toBe(0);
        expect(lamps[3].roadLayer).toBe(2);
        expect(lamps[4].roadLayer).toBe(2);
    });

    test('P109 — sparse checkpoints + lamps must not produce duplicate positions', () => {
        // Closed rectangular loop, perimeter ≈ 2400, only 4 checkpoints
        // (one per side). With spacing = 300 → 8 lamps, multiple lamps
        // share a nearest checkpoint. Pre-fix the `lampIdx % 2` side
        // alternation caused every-other-same-side reuse on the same cp
        // → exact-position duplicates ("double brightness" halos). Fix:
        // track used (cpIdx, side) endpoints and pick the next-nearest
        // unused endpoint, so no two lamps share a position when there
        // are enough cp endpoints to cover the lamp count.
        const samples: { x: number; y: number }[] = [];
        const step = 20;
        for (let x = 0; x <= 800; x += step) samples.push({ x, y: 0 });
        for (let y = step; y <= 400; y += step) samples.push({ x: 800, y });
        for (let x = 800 - step; x >= 0; x -= step) samples.push({ x, y: 400 });
        for (let y = 400 - step; y >= step; y -= step) samples.push({ x: 0, y });
        const widthSeries = samples.map(() => 1);
        const annotations = samples.map(() => ({ layer: 0 }));
        // 4 sparse checkpoints, one per side midpoint, .a / .b spanning across.
        const checkpoints = [
            { a: { x: 400, y: -60 }, b: { x: 400, y: 60 } },
            { a: { x: 740, y: 200 }, b: { x: 860, y: 200 } },
            { a: { x: 400, y: 460 }, b: { x: 400, y: 340 } },
            { a: { x: 60, y: 200 }, b: { x: -60, y: 200 } },
        ];
        const c = { samples, widthSeries, halfWidth: 60, annotations, checkpoints };
        const lamps = placeLampsAlongCenterline(c, { spacing: 300 });
        expect(lamps.length).toBeGreaterThanOrEqual(4);
        // No exact-position duplicates.
        const seen = new Set<string>();
        for (const l of lamps) {
            const key = `${l.x.toFixed(2)}|${l.y.toFixed(2)}`;
            expect(seen.has(key)).toBe(false);
            seen.add(key);
        }
    });

    test('degenerate inputs — empty or single-sample → no lamps', () => {
        expect(placeLampsAlongCenterline(
            { samples: [], widthSeries: [], halfWidth: 60, annotations: [] },
            { spacing: 50 },
        )).toEqual([]);
        expect(placeLampsAlongCenterline(
            { samples: [{ x: 0, y: 0 }], widthSeries: [1], halfWidth: 60, annotations: [{ layer: 0 }] },
            { spacing: 50 },
        )).toEqual([]);
    });
});
