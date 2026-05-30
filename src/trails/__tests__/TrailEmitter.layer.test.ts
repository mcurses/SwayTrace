import { describe, expect, it } from '@jest/globals';
import { TrailEmitter } from '../TrailEmitter';
import { TrailStageConfig, MAX_TRAIL_WEIGHT } from '../TrailConfig';

/**
 * E13.1 — trail stamps carry the layer the car was on at emission time.
 * Used by E13.2/13.3/13.4 so trails on the bridge live on a separate
 * canvas from trails on the underpass — both fade independently and the
 * bridge fade no longer fights the trails-wash overpaint.
 */

function makeStubPlayer(carLayer: number): any {
    const car = {
        layer: carLayer,
        position: { x: 100, y: 200 },
        velocity: { x: 0, y: 0 },
        getAngle: () => 0,
        getPos: () => ({ x: 100, y: 200 }),
        getCorners: () => [
            { x: 90, y: 190 }, { x: 110, y: 190 },
            { x: 110, y: 210 }, { x: 90, y: 210 },
        ],
        isDrifting: false,
    };
    return {
        car,
        score: { driftScore: 0, frameScore: 0, highScore: 0, curveScore: 0 },
    };
}

const passthroughStage: TrailStageConfig = {
    id: 'test',
    enabled: true,
    when: () => true,
    progress: () => 0.5,
    weight: () => MAX_TRAIL_WEIGHT,
    color: () => ({ h: 0, s: 0, b: 0, a: 0.5 }),
    tireTargets: ['center'],
    baseHz: 1000,
    minHz: 1,
    maxHz: 100000,
    invFreqWithWeightExponent: 0,
    angleSource: 'carAngle',
    minScore: 0,
    maxScore: 100000,
};

describe('TrailEmitter — layer propagation', () => {
    it('stamps include the car layer the player is on', () => {
        const emitter = new TrailEmitter([passthroughStage]);
        const stamps0 = emitter.getStamps(10_000, makeStubPlayer(0));
        const stamps1 = emitter.getStamps(20_000, makeStubPlayer(1));
        expect(stamps0.length).toBeGreaterThan(0);
        expect(stamps1.length).toBeGreaterThan(0);
        expect(stamps0[0].layer).toBe(0);
        expect(stamps1[0].layer).toBe(1);
    });

    it('layer defaults to 0 for a car missing the field (back-compat)', () => {
        const emitter = new TrailEmitter([passthroughStage]);
        const player = makeStubPlayer(0);
        delete player.car.layer;
        const stamps = emitter.getStamps(30_000, player);
        expect(stamps[0].layer).toBe(0);
    });

    // E22.1 — when the car is currently inside a ramp polygon, stamp's
    // layer is overridden to the ramp's lo layer so the WebGL warp pass
    // (E22.3) only needs to sample a single trail canvas.
    it('E22.1 — layerResolver override re-routes ramp stamps to the ramp lo layer', () => {
        const emitter = new TrailEmitter([passthroughStage]);
        // Resolver returns 0 for any point (= the ramp's lo layer in this synthetic case).
        emitter.setLayerResolver(() => 0);
        const stamps = emitter.getStamps(40_000, makeStubPlayer(2)); // car is on layer 2 (mid-ramp)
        expect(stamps[0].layer).toBe(0); // re-routed to lo
    });

    it('E22.1 — layerResolver returning null falls back to car.layer (off-ramp behavior)', () => {
        const emitter = new TrailEmitter([passthroughStage]);
        emitter.setLayerResolver(() => null);
        const stamps = emitter.getStamps(50_000, makeStubPlayer(2));
        expect(stamps[0].layer).toBe(2); // unchanged from car.layer
    });

    it('E22.1 — without setLayerResolver, behaves like before (uses car.layer)', () => {
        const emitter = new TrailEmitter([passthroughStage]);
        const stamps = emitter.getStamps(60_000, makeStubPlayer(2));
        expect(stamps[0].layer).toBe(2);
    });
});
