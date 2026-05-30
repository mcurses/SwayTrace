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
        // Lamp at arc=100 → on a layer-0 sample → layer 1
        // Lamp at arc=400 → annotation.layer === 2 → layer 3
        // Lamp at arc=500 → annotation.layer === 2 → layer 3
        expect(lamps[0].layer).toBe(1);
        expect(lamps[3].layer).toBe(3);
        expect(lamps[4].layer).toBe(3);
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
