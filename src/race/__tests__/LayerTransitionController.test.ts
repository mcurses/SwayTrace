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
