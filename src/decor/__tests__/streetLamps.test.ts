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

    test('P110 — adjacent lamps must not come from the same checkpoint (no across-road pairing)', () => {
        // Closed loop perimeter 2000, with only 3 checkpoints at arc 500,
        // 1000, 1500. Lamp spacing 300 → 6 arc steps. Each pair of
        // consecutive arc-steps shares its nearest checkpoint (e.g.
        // arc=300 and arc=600 both pick cp at 500). Pre-fix this produced
        // 3 perpendicular pairs across the road. Post-fix adjacent lamps
        // must come from different checkpoints.
        const samples: { x: number; y: number }[] = [];
        const step = 10;
        // Rectangle 700×300, perimeter = 2*(700+300) = 2000.
        for (let x = 0; x <= 700; x += step) samples.push({ x, y: 0 });
        for (let y = step; y <= 300; y += step) samples.push({ x: 700, y });
        for (let x = 700 - step; x >= 0; x -= step) samples.push({ x, y: 300 });
        for (let y = 300 - step; y >= step; y -= step) samples.push({ x: 0, y });
        const widthSeries = samples.map(() => 1);
        const annotations = samples.map(() => ({ layer: 0 }));
        // Three checkpoints, each spanning across the road.
        // arc=500 sits at (500, 0) on bottom edge; arc=1000 wraps to (700, 300)
        // approx (after 700 along bottom + 300 along right); arc=1500 wraps to
        // (200, 300) approx on top edge.
        const checkpoints = [
            { a: { x: 500, y: -60 }, b: { x: 500, y: 60 } },     // bottom-edge cp
            { a: { x: 760, y: 300 }, b: { x: 640, y: 300 } },    // top-right corner-ish cp
            { a: { x: 200, y: 360 }, b: { x: 200, y: 240 } },    // top-edge cp
        ];
        const c = { samples, widthSeries, halfWidth: 60, annotations, checkpoints };
        const lamps = placeLampsAlongCenterline(c, { spacing: 300 });
        // Classify each lamp by which (cpIdx, side) it came from.
        const cpForLamp = lamps.map(l => {
            for (let i = 0; i < checkpoints.length; i++) {
                const cp = checkpoints[i];
                if (Math.abs(l.x - cp.a.x) < 1 && Math.abs(l.y - cp.a.y) < 1) return i;
                if (Math.abs(l.x - cp.b.x) < 1 && Math.abs(l.y - cp.b.y) < 1) return i;
            }
            return -1;
        });
        // Every lamp must come from a checkpoint.
        for (const cp of cpForLamp) expect(cp).toBeGreaterThanOrEqual(0);
        // No two ADJACENT lamps come from the same checkpoint.
        for (let i = 1; i < cpForLamp.length; i++) {
            expect(cpForLamp[i]).not.toBe(cpForLamp[i - 1]);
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
