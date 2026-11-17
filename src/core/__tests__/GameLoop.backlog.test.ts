import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';
import { GameLoop } from '../GameLoop';

const STEP = 1000 / 120;
const MAX = 8;

describe('GameLoop — a slow spell does not leave a backlog (E62.1)', () => {
    let frameCb: ((now: number) => void) | null = null;
    let now = 0;
    const g = globalThis as unknown as Record<string, unknown>;
    const saved = { raf: g.requestAnimationFrame, caf: g.cancelAnimationFrame, perf: g.performance };

    beforeEach(() => {
        now = 0;
        frameCb = null;
        g.requestAnimationFrame = (cb: (n: number) => void) => { frameCb = cb; return 1; };
        g.cancelAnimationFrame = () => undefined;
        g.performance = { now: () => now };
    });
    afterEach(() => {
        g.requestAnimationFrame = saved.raf;
        g.cancelAnimationFrame = saved.caf;
        g.performance = saved.perf;
    });

    function make() {
        let steps = 0;
        const loop = new GameLoop({ fixedStepMs: STEP, maxSteps: MAX, onStep: () => { steps++; }, onFrame: () => undefined });
        loop.start();
        const frame = (dtMs: number): number => {
            const before = steps;
            now += dtMs;
            frameCb!(now);
            return steps - before;
        };
        return { loop, frame };
    }

    it('after slow frames, a normal frame runs a normal number of steps', () => {
        const { frame } = make();
        // 5 fps for two seconds: every frame hits the cap.
        for (let i = 0; i < 10; i++) expect(frame(200)).toBe(MAX);
        // Back to 60 fps: two steps a frame, not eight.
        const counts = [frame(1000 / 60), frame(1000 / 60), frame(1000 / 60)];
        for (const c of counts) expect(c).toBeLessThanOrEqual(3);
    });

    it('the interpolation fraction stays within one step after a capped frame', () => {
        const { loop, frame } = make();
        frame(250);
        expect(loop.getInterpAlpha()).toBeGreaterThanOrEqual(0);
        expect(loop.getInterpAlpha()).toBeLessThan(1);
    });

    it('at normal frame rates no time is dropped', () => {
        const { frame } = make();
        let total = 0;
        for (let i = 0; i < 600; i++) total += frame(1000 / 60);
        // 10 s at 120 Hz, give or take the step in flight.
        expect(Math.abs(total - 1200)).toBeLessThanOrEqual(1);
    });

    it('a frame just under the cap keeps its remainder', () => {
        const { loop, frame } = make();
        expect(frame(STEP * 7.5)).toBe(7);
        expect(loop.getInterpAlpha()).toBeCloseTo(0.5, 6);
    });
});
