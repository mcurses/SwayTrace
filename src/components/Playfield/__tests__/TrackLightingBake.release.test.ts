import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';

/**
 * E62.5 — the lighting bake used to create a throwaway half-map-size GL
 * context, keep its bake context for the whole session, and publish empty
 * lighting when the context was lost.
 */

interface FakeGL { width: number; height: number; disposed: boolean; bakes: number }
const made: FakeGL[] = [];
const control = { enabled: true, lostAfterBakes: Infinity };
const log: string[] = [];

jest.mock('../../../render/PointLightGL', () => ({
    PointLightGL: class {
        private rec: FakeGL;
        constructor(opts: { width: number; height: number }) {
            this.rec = { width: opts.width, height: opts.height, disposed: false, bakes: 0 };
            made.push(this.rec);
            log.push(`gl ${opts.width}x${opts.height}`);
        }
        isEnabled() { return control.enabled; }
        isContextLost() { return this.rec.bakes >= control.lostAfterBakes; }
        getOutputCanvas() { return { width: this.rec.width, height: this.rec.height }; }
        bake() {
            this.rec.bakes++;
            log.push('pass');
            if (this.rec.bakes >= control.lostAfterBakes) return null;
            return fakeCanvas();
        }
        dispose() { this.rec.disposed = true; log.push('gl released'); }
    },
}));

import { TrackLightingBake, type LightingBakeInput } from '../TrackLightingBake';

interface FakeCanvas { width: number; height: number; getContext(): unknown }
function fakeCanvas(): FakeCanvas {
    return {
        width: 64, height: 64,
        getContext: () => ({ save() { /* fake */ }, restore() { /* fake */ }, fill() { /* fake */ }, globalCompositeOperation: '', fillStyle: '' }),
    };
}

const g0 = globalThis as unknown as Record<string, unknown>;
const saved = { Path2D: g0.Path2D, localStorage: g0.localStorage };
let stored: Record<string, string> = {};

beforeEach(() => {
    made.length = 0; log.length = 0; stored = {};
    control.enabled = true; control.lostAfterBakes = Infinity;
    g0.Path2D = class { moveTo() { /* fake */ } lineTo() { /* fake */ } closePath() { /* fake */ } };
    g0.localStorage = { getItem: (k: string) => stored[k] ?? null, setItem: (k: string, v: string) => { stored[k] = v; } };
});
afterEach(() => { g0.Path2D = saved.Path2D; g0.localStorage = saved.localStorage; });

function input(over: Partial<LightingBakeInput> = {}): LightingBakeInput {
    const lamp = (x: number, y: number, roadLayer: number) => ({ x, y, roadLayer, radius: 200, bulbHeight: 30, colorCss: '#fff' });
    return {
        streetLamps: [lamp(1000, 1000, 0), lamp(3000, 2000, 1)] as never,
        mapSize: { width: 7400, height: 6100 },
        roadLayers: [0, 1],
        centerlineSamples: [{ x: 800, y: 800 }, { x: 3200, y: 2200 }],
        boundaries: [] as never,
        suppressPrimary: true,
        extraBoundariesForRender: [],
        extraLayerForRender: [],
        extraBridgeOverForRender: [],
        rampPolygons: [{ polygon: [[0, 0], [10, 0], [10, 10], [0, 10]], fromLayer: 0, toLayer: 1 }],
        trackName: 'night-loop',
        force: true,
        ...over,
    };
}

describe('the lighting bake gives its memory back (E62.5)', () => {
    it('creates one GL context per bake, at bake size, and releases it when done', () => {
        const bake = new TrackLightingBake();
        expect(bake.bake(input())).toBeGreaterThanOrEqual(0);
        expect(made.length).toBe(1);
        // Lamp extent 2400 x 1400 world units at half resolution = 1200 x 700, not the 3700 x 3050 half map.
        expect([made[0].width, made[0].height]).toEqual([1200, 700]);
        expect(made[0].disposed).toBe(true);
        expect(log[log.length - 1]).toBe('gl released');
        expect(bake.getCanvasForLayer(0)).not.toBeNull();
        expect(bake.getCanvasForLayer(1)).not.toBeNull();
        expect(bake.getRampLitCanvas()).not.toBeNull();
    });

    it('a second bake starts from a fresh context and empties the previous lighting first', () => {
        const bake = new TrackLightingBake();
        bake.bake(input());
        const old = [bake.getCanvasForLayer(0)!, bake.getCanvasForLayer(1)!, bake.getRampLitCanvas()!];
        bake.bake(input());
        expect(made.length).toBe(2);
        expect(made.every((m) => m.disposed)).toBe(true);
        expect(old.every((c) => c.width === 0 && c.height === 0)).toBe(true);
        expect(bake.getCanvasForLayer(0)!.width).toBeGreaterThan(0);
    });

    it('reports the time of every pass: one per lit road layer and one for the ramps', () => {
        const bake = new TrackLightingBake();
        bake.bake(input());
        const passes = bake.getLastBakeBreakdown();
        expect(passes.map((p) => p.pass)).toEqual(['layer 0', 'layer 1', 'ramps']);
        expect(passes.every((p) => p.ms >= 0)).toBe(true);
        expect([passes[0].width, passes[0].height]).toEqual([1200, 700]);
    });

    it('a context lost during the bake is a failed bake: no half lighting, no remembered time', () => {
        control.lostAfterBakes = 2;
        const bake = new TrackLightingBake();
        expect(bake.bake(input())).toBe(-1);
        expect(bake.getCanvasForLayer(0)).toBeNull();
        expect(bake.getCanvasForLayer(1)).toBeNull();
        expect(bake.getRampLitCanvas()).toBeNull();
        expect(stored['lighting_bake_ms__night-loop']).toBeUndefined();
        expect(bake.getLastBakeFailure()).toBe('context-lost');
        expect(made[0].disposed).toBe(true);
    });

    it('without WebGL2 nothing is baked and nothing leaks', () => {
        control.enabled = false;
        const bake = new TrackLightingBake();
        expect(bake.bake(input())).toBe(-1);
        expect(made.length).toBe(1);
        expect(made[0].disposed).toBe(true);
        expect(bake.getLastBakeFailure()).toBe('no-webgl2');
    });

    it('no lamps: no context is created at all', () => {
        const bake = new TrackLightingBake();
        expect(bake.bake(input({ streetLamps: [] }))).toBe(-1);
        expect(made.length).toBe(0);
    });

    it('a track whose last bake was slow is still skipped without creating a context', () => {
        stored['lighting_bake_ms__night-loop'] = '900';
        const bake = new TrackLightingBake();
        expect(bake.bake(input({ force: false }))).toBe(-1);
        expect(made.length).toBe(0);
    });
});
