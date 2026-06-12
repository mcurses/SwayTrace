import { describe, expect, it } from '@jest/globals';
import { LayerTransitionController, pointInPolygon } from '../LayerTransitionController';

describe('pointInPolygon', () => {
    const square: number[][] = [[0, 0], [10, 0], [10, 10], [0, 10]];
    it('returns true inside', () => expect(pointInPolygon(5, 5, square)).toBe(true));
    it('returns false outside', () => expect(pointInPolygon(15, 5, square)).toBe(false));
});

describe('LayerTransitionController', () => {
    const ramp = {
        id: 'r1',
        polygon: [[0, 0], [10, 0], [10, 10], [0, 10]],
        fromLayer: 0,
        toLayer: 1,
        kind: 'ramp' as const,
    };

    it('swaps car.layer on entry when fromLayer matches', () => {
        const c = new LayerTransitionController();
        c.setTransitions([ramp]);
        const car = { position: { x: 5, y: 5 }, layer: 0 };
        const fired = c.apply(car);
        expect(fired).toBe(ramp);
        expect(car.layer).toBe(1);
    });

    it('does not retrigger while still inside', () => {
        const c = new LayerTransitionController();
        c.setTransitions([ramp]);
        const car = { position: { x: 5, y: 5 }, layer: 0 };
        c.apply(car); // first fire, layer 0 -> 1
        const second = c.apply(car); // still inside
        expect(second).toBe(null);
        expect(car.layer).toBe(1);
    });

    it('rearms after car exits the zone', () => {
        const c = new LayerTransitionController();
        c.setTransitions([ramp]);
        const car = { position: { x: 5, y: 5 }, layer: 0 };
        c.apply(car);
        car.position.x = 50; // outside
        c.apply(car);
        car.position.x = 5;
        car.layer = 0;
        const refired = c.apply(car);
        expect(refired).toBe(ramp);
        expect(car.layer).toBe(1);
    });

    it('does not fire when car.layer differs from fromLayer', () => {
        const c = new LayerTransitionController();
        c.setTransitions([ramp]);
        const car = { position: { x: 5, y: 5 }, layer: 2 };
        const fired = c.apply(car);
        expect(fired).toBe(null);
        expect(car.layer).toBe(2);
    });
});

describe('LayerTransitionController — E18.1 smooth renderLayer', () => {
    // Rectangular ramp: tangent runs along +x, 0..10 long, ±5 across.
    // fromLayer side = x=0 edge, toLayer side = x=10 edge.
    const ramp = {
        id: 'r1',
        polygon: [[0, 5], [10, 5], [10, -5], [0, -5]],
        fromLayer: 0,
        toLayer: 1,
        kind: 'ramp' as const,
    };

    it('apply() snaps car.renderLayer = car.layer when outside any transition', () => {
        const c = new LayerTransitionController();
        c.setTransitions([ramp]);
        const car = { position: { x: 100, y: 0 }, layer: 2, renderLayer: 999 };
        c.apply(car);
        expect(car.renderLayer).toBe(2);
    });

    it('apply() lerps renderLayer from fromLayer at entry edge to toLayer at exit edge', () => {
        const c = new LayerTransitionController();
        c.setTransitions([ramp]);
        // Halfway through the polygon along the long axis (x=5 of 0..10)
        // ⇒ t ≈ 0.5 ⇒ renderLayer ≈ 0.5 between fromLayer=0 and toLayer=1.
        const car = { position: { x: 5, y: 0 }, layer: 0, renderLayer: 0 };
        c.apply(car);
        // After the integer swap, car.layer === toLayer === 1; renderLayer
        // is the lerped value derived from geometric progress.
        expect(car.layer).toBe(1);
        expect(car.renderLayer).toBeGreaterThan(0.4);
        expect(car.renderLayer).toBeLessThan(0.6);
    });

    it('renderLayer monotonically grows as car drives across the ramp', () => {
        const c = new LayerTransitionController();
        c.setTransitions([ramp]);
        const car = { position: { x: 1, y: 0 }, layer: 0, renderLayer: 0 };
        c.apply(car);
        const r1 = car.renderLayer;
        car.position.x = 5;
        c.apply(car);
        const r2 = car.renderLayer;
        car.position.x = 9;
        c.apply(car);
        const r3 = car.renderLayer;
        expect(r1).toBeLessThan(r2);
        expect(r2).toBeLessThan(r3);
        // Bounds: r1 near fromLayer (0), r3 near toLayer (1)
        expect(r1).toBeLessThan(0.2);
        expect(r3).toBeGreaterThan(0.8);
    });

    it('renderLayer descends when car backtracks across the ramp', () => {
        const c = new LayerTransitionController();
        c.setTransitions([ramp]);
        // Car arrives from the toLayer side (already on layer 1, entering at x=10).
        const car = { position: { x: 9, y: 0 }, layer: 1, renderLayer: 1 };
        c.apply(car);
        const r1 = car.renderLayer; // near 1 (toLayer side)
        car.position.x = 5;
        c.apply(car);
        const r2 = car.renderLayer; // around 0.5
        car.position.x = 1;
        c.apply(car);
        const r3 = car.renderLayer; // near 0 (fromLayer side)
        expect(r1).toBeGreaterThan(0.8);
        expect(r2).toBeGreaterThan(0.4);
        expect(r2).toBeLessThan(0.6);
        expect(r3).toBeLessThan(0.2);
    });

    // E18.3 — portals retired: a transition with kind='portal' behaves
    // identically to a ramp. Smooth scale lerps the same, integer swap
    // fires the same. This guards old bundles where seams were authored
    // as portals — they keep working as ramps after the migration.
    it('treats kind=portal transitions as ramps (smooth lerp + integer swap)', () => {
        const portal = { ...ramp, id: 'p1', kind: 'portal' as const };
        const c = new LayerTransitionController();
        c.setTransitions([portal]);
        const car = { position: { x: 5, y: 0 }, layer: 0, renderLayer: 0 };
        const fired = c.apply(car);
        expect(fired).toBe(portal);
        expect(car.layer).toBe(1);
        expect(car.renderLayer).toBeGreaterThan(0.4);
        expect(car.renderLayer).toBeLessThan(0.6);
    });
});

describe('LayerTransitionController.loLayerForPoint (E22.1)', () => {
    const rampUp = {
        id: 'rampUp',
        polygon: [[0, 0], [10, 0], [10, 10], [0, 10]],
        fromLayer: 0,
        toLayer: 2,
        kind: 'ramp' as const,
    };
    const rampDown = {
        id: 'rampDown',
        polygon: [[20, 20], [30, 20], [30, 30], [20, 30]],
        fromLayer: 3,
        toLayer: 1,
        kind: 'ramp' as const,
    };

    it('returns min(from, to) for a point inside the ramp', () => {
        const c = new LayerTransitionController();
        c.setTransitions([rampUp, rampDown]);
        expect(c.loLayerForPoint(5, 5)).toBe(0);   // inside rampUp; lo = min(0, 2)
        expect(c.loLayerForPoint(25, 25)).toBe(1); // inside rampDown; lo = min(3, 1)
    });

    it('returns null for a point outside any ramp', () => {
        const c = new LayerTransitionController();
        c.setTransitions([rampUp, rampDown]);
        expect(c.loLayerForPoint(50, 50)).toBeNull();
    });

    it('returns null when no transitions are installed', () => {
        const c = new LayerTransitionController();
        expect(c.loLayerForPoint(5, 5)).toBeNull();
    });

    it('skips degenerate same-layer transitions', () => {
        const c = new LayerTransitionController();
        c.setTransitions([{
            id: 'degen',
            polygon: [[0, 0], [10, 0], [10, 10], [0, 10]],
            fromLayer: 2,
            toLayer: 2,
            kind: 'ramp' as const,
        }]);
        expect(c.loLayerForPoint(5, 5)).toBeNull();
    });
});

describe('LayerTransitionController.rampHiForPoint (E47)', () => {
    const rampUp = {
        id: 'rampUp', polygon: [[0, 0], [10, 0], [10, 10], [0, 10]],
        fromLayer: 0, toLayer: 2, kind: 'ramp' as const,
    };
    const rampDown = {
        id: 'rampDown', polygon: [[20, 20], [30, 20], [30, 30], [20, 30]],
        fromLayer: 3, toLayer: 1, kind: 'ramp' as const,
    };

    it('returns max(from, to) regardless of direction', () => {
        const c = new LayerTransitionController();
        c.setTransitions([rampUp, rampDown]);
        expect(c.rampHiForPoint(5, 5)).toBe(2);    // rampUp: max(0, 2)
        expect(c.rampHiForPoint(25, 25)).toBe(3);  // rampDown: max(3, 1)
    });

    it('returns null outside any ramp / with none installed', () => {
        const c = new LayerTransitionController();
        c.setTransitions([rampUp]);
        expect(c.rampHiForPoint(50, 50)).toBeNull();
        expect(new LayerTransitionController().rampHiForPoint(5, 5)).toBeNull();
    });

    it('skips degenerate same-layer transitions', () => {
        const c = new LayerTransitionController();
        c.setTransitions([{
            id: 'degen', polygon: [[0, 0], [10, 0], [10, 10], [0, 10]],
            fromLayer: 2, toLayer: 2, kind: 'ramp' as const,
        }]);
        expect(c.rampHiForPoint(5, 5)).toBeNull();
    });
});
