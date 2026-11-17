import { describe, expect, it } from '@jest/globals';
import { TrackLifecycle } from '../TrackLifecycle';
import { applySpawnTo, startLineSpawn } from '../SessionPoseManager';
import { ParticleSystem } from '../../particles/ParticleSystem';

/**
 * Review 2026-11: switching tracks left skid trails, particles and the
 * car's position/layer/height from the previous track in place.
 */

const line = (ax: number, ay: number, bx: number, by: number) => ({ a: { x: ax, y: ay }, b: { x: bx, y: by } });

function fakeCar() {
    return { position: { x: 900, y: 900 }, velocity: { x: 5, y: 5 }, angle: 1, layer: 2, renderLayer: 1.5, z: 40, vz: 12 };
}

function fakeGame(checkpoints: ReturnType<typeof line>[], restored: unknown = null) {
    const car = fakeCar();
    const g = {
        trailsByLayer: new Map<number, unknown>([[0, {}], [1, {}]]),
        trailsOverdrawCounter: 7,
        particleSystem: { cleared: 0, clear() { this.cleared++; } },
        track: { checkpoints },
        pose: { poseForLoadedTrack: () => restored },
        pendingSpawn: null as unknown,
        playerManager: { getLocalPlayer: () => ({ car }) },
    };
    return { g, car };
}

describe('startLineSpawn', () => {
    it('is null without checkpoints', () => {
        expect(startLineSpawn([])).toBeNull();
        expect(startLineSpawn(undefined)).toBeNull();
    });

    it('sits mid start line and faces the next checkpoint, whichever way the line is wound', () => {
        const next = line(100, 0, 100, 10);
        for (const start of [line(0, 0, 0, 10), line(0, 10, 0, 0)]) {
            const s = startLineSpawn([start, next])!;
            expect(s.x).toBe(0);
            expect(s.y).toBe(5);
            expect(Math.cos(s.angle)).toBeCloseTo(1);
            expect(Math.sin(s.angle)).toBeCloseTo(0);
        }
    });
});

describe('applySpawnTo', () => {
    it('puts the car on the ground of its layer with no speed', () => {
        const car = fakeCar();
        applySpawnTo({ car } as never, { x: 1, y: 2, angle: 3, layer: 0 });
        expect(car).toEqual({ position: { x: 1, y: 2 }, velocity: { x: 0, y: 0 }, angle: 3, layer: 0, renderLayer: 0, z: 0, vz: 0 });
    });
});

describe('TrackLifecycle.resetPerTrackState', () => {
    it('drops trails and particles and moves the car to the start line', () => {
        const { g, car } = fakeGame([line(0, 0, 0, 10), line(100, 0, 100, 10)]);
        new TrackLifecycle(g as never).resetPerTrackState('anyTrack');

        expect(g.trailsByLayer.size).toBe(0);
        expect(g.trailsOverdrawCounter).toBe(0);
        expect(g.particleSystem.cleared).toBe(1);
        expect(car.position).toEqual({ x: 0, y: 5 });
        expect(car.velocity).toEqual({ x: 0, y: 0 });
        expect(car.layer).toBe(0);
        expect(car.renderLayer).toBe(0);
        expect(car.z).toBe(0);
        expect(g.pendingSpawn).toMatchObject({ x: 0, y: 5, layer: 0 });
    });

    it('prefers the pose saved for this track', () => {
        const { g, car } = fakeGame([line(0, 0, 0, 10)], { x: 77, y: 88, angle: 0.5, layer: 1 });
        new TrackLifecycle(g as never).resetPerTrackState('anyTrack');
        expect(car.position).toEqual({ x: 77, y: 88 });
        expect(car.layer).toBe(1);
        expect(car.renderLayer).toBe(1);
    });

    it('still clears trails on a track without checkpoints and leaves the car alone', () => {
        const { g, car } = fakeGame([]);
        new TrackLifecycle(g as never).resetPerTrackState('anyTrack');
        expect(g.trailsByLayer.size).toBe(0);
        expect(car.position).toEqual({ x: 900, y: 900 });
        expect(g.pendingSpawn).toBeNull();
    });
});

describe('ParticleSystem.clear', () => {
    it('leaves no live particles', () => {
        const ps = new ParticleSystem(50, 50);
        ps.spawnPickupBurst(0, 0, 0, 0);
        expect(ps.getActiveParticleCount()).toBeGreaterThan(0);
        ps.clear();
        expect(ps.getActiveParticleCount()).toBe(0);
    });
});
