import { describe, expect, test } from '@jest/globals';
import { buildReplay } from '../GhostReplay';

const straightLine: [number, number][] = [
    [0, 0],
    [100, 0],
    [200, 0],
    [300, 0],
    [400, 0],
];

describe('GhostReplay.buildReplay', () => {
    test('sample(0) returns first waypoint with angle toward the second', () => {
        const r = buildReplay(straightLine, 4000);
        const f = r.sample(0);
        expect(f).not.toBeNull();
        expect(f!.x).toBeCloseTo(0, 5);
        expect(f!.y).toBeCloseTo(0, 5);
        // straight line along +x → angle ≈ 0
        expect(f!.angle).toBeCloseTo(0, 5);
    });

    test('sample(lapMs) returns last waypoint with angle from second-to-last to last', () => {
        const r = buildReplay(straightLine, 4000);
        const f = r.sample(4000);
        expect(f!.x).toBeCloseTo(400, 5);
        expect(f!.y).toBeCloseTo(0, 5);
        expect(f!.angle).toBeCloseTo(0, 5);
    });

    test('sample(lapMs / 2) lands ~halfway through the path', () => {
        const r = buildReplay(straightLine, 4000);
        const f = r.sample(2000);
        // 4 segments of 1000ms each → t=2000 sits at start of segment 3
        // (boundary between waypoint 2 and 3). x ≈ 200.
        expect(f!.x).toBeCloseTo(200, 1);
        expect(f!.y).toBeCloseTo(0, 5);
    });

    test('sample(t > lapMs) returns null — ghost vanished after finishing its lap', () => {
        const r = buildReplay(straightLine, 4000);
        expect(r.sample(4001)).toBeNull();
        expect(r.sample(99_999)).toBeNull();
    });

    test('sample(t < 0) returns null — ghost is not active before lap start', () => {
        const r = buildReplay(straightLine, 4000);
        expect(r.sample(-1)).toBeNull();
    });

    test('degenerate single-waypoint path returns the waypoint with angle 0', () => {
        const r = buildReplay([[10, 20]], 1000);
        const f = r.sample(0);
        expect(f!.x).toBe(10);
        expect(f!.y).toBe(20);
        expect(f!.angle).toBe(0);
    });

    test('empty path returns null at every sample', () => {
        const r = buildReplay([], 1000);
        expect(r.sample(0)).toBeNull();
        expect(r.sample(500)).toBeNull();
    });

    test('right-angle turn — angle interpolates between segments', () => {
        // L-shape: (0,0) → (100,0) → (100,100). Two equal-time segments.
        const path: [number, number][] = [[0, 0], [100, 0], [100, 100]];
        const r = buildReplay(path, 2000);
        // mid first segment (t = 500ms) → heading along +x → angle ≈ 0
        const fEarly = r.sample(500);
        expect(fEarly!.angle).toBeCloseTo(0, 3);
        // mid second segment (t = 1500ms) → heading along +y → angle ≈ π/2
        const fLate = r.sample(1500);
        expect(fLate!.angle).toBeCloseTo(Math.PI / 2, 3);
    });

    test('getTotalMs + getWaypointCount expose metadata', () => {
        const r = buildReplay(straightLine, 4321);
        expect(r.getTotalMs()).toBe(4321);
        expect(r.getWaypointCount()).toBe(5);
    });
});
