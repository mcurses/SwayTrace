import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { TrackLifecycle } from '../TrackLifecycle';
import { installFakeDocument } from '../../render/gl/testing/fakeDocument';

/**
 * E62.4 — a track load used to build the big per-layer road canvases twice
 * (three times at boot) and left the old set to the garbage collector.
 */

interface FakeCanvas { id: number; width: number; height: number; getContext(): unknown }

const log: string[] = [];
let made: FakeCanvas[] = [];
let createCanvas: () => FakeCanvas = () => { throw new Error('no fake document'); };
let removeDocument: () => void = () => undefined;

beforeEach(() => {
    log.length = 0;
    made = [];
    createCanvas = () => {
            const c: FakeCanvas = {
                id: made.length, width: 300, height: 150,
                getContext: () => ({ setTransform() { /* fake */ }, globalAlpha: 1 }),
            };
            made.push(c);
            log.push(`create#${c.id}`);
            return c;
    };
    removeDocument = installFakeDocument(() => createCanvas());
});
afterEach(() => { removeDocument(); jest.restoreAllMocks(); });

function fakeGame(layers: number[]) {
    const g = {
        mapSize: { width: 5000, height: 4000 },
        trackLayerCanvases: null as Map<number, { canvas: FakeCanvas }> | null,
        trackCanvas: { width: 1, height: 1 },
        trackCtx: { clearRect() { /* fake */ } },
        track: {
            getRoadLayers: () => layers,
            getLayerChunkAABB: () => [100, 100, 900, 700] as const,
            drawLayer: (_ctx: unknown, layer: number) => { log.push(`draw L${layer}`); },
        },
        worldRenderer: {
            setLayerCanvases: (map: unknown) => { log.push(map === null ? 'renderer: none' : 'renderer: new set'); },
        },
    };
    return g;
}

describe('road surfaces are built once and the old ones are released first (E62.4)', () => {
    it('one build makes one canvas per road layer', () => {
        const g = fakeGame([0, 1]);
        const life = new TrackLifecycle(g as never);
        life.rerenderTrack();
        expect(made.length).toBe(2);
        expect(log.filter((l) => l.startsWith('draw'))).toEqual(['draw L0', 'draw L1']);
        expect(life.getSurfaceBuildCount()).toBe(1);
    });

    it('the previous set is emptied and its GPU copies dropped before any new canvas exists', () => {
        const g = fakeGame([0, 1]);
        const life = new TrackLifecycle(g as never);
        life.rerenderTrack();
        const old = [...g.trackLayerCanvases!.values()].map((s) => s.canvas);
        expect(old.every((c) => c.width > 0)).toBe(true);
        log.length = 0;
        const widthsAtCreate: number[][] = [];
        const create = createCanvas;
        createCanvas = () => { widthsAtCreate.push(old.map((c) => c.width)); return create(); };

        life.rerenderTrack();

        expect(log[0]).toBe('renderer: none');
        expect(widthsAtCreate.length).toBe(2);
        expect(widthsAtCreate.every((w) => w.every((x) => x === 0))).toBe(true);
        expect(old.every((c) => c.width === 0 && c.height === 0)).toBe(true);
        expect(log[log.length - 1]).toBe('renderer: new set');
        expect([...g.trackLayerCanvases!.values()].every((s) => s.canvas.width > 0)).toBe(true);
    });

    it('the geometry steps of a load do not build surfaces themselves', () => {
        const g = {
            ...fakeGame([0]),
            layerTransitions: { setTransitions() { /* fake */ } },
        };
        Object.assign(g.track, {
            setExtraRegions() { /* fake */ }, setSuppressPrimary() { /* fake */ },
            setCenterlineAnnotations() { /* fake */ }, setRampPolygons() { /* fake */ },
        });
        const life = new TrackLifecycle(g as never);
        life.applyExtraRegions('default');
        life.applyLayerTransitions('default');
        expect(made.length).toBe(0);
        expect(life.getSurfaceBuildCount()).toBe(0);
    });

    it('a load that fails half way still builds the surfaces once (the full load is counted in probe 43)', () => {
        const life = new TrackLifecycle(fakeGame([0, 1]) as never);
        const steps: string[] = [];
        jest.spyOn(life, 'applyExtraRegions').mockImplementation(() => { steps.push('regions'); });
        jest.spyOn(life, 'applyLayerTransitions').mockImplementation(() => { steps.push('transitions'); });
        jest.spyOn(life, 'rerenderTrack').mockImplementation(() => { steps.push('build'); });
        jest.spyOn(console, 'error').mockImplementation(() => undefined);
        // The fake game lacks most of what a load touches, so the load fails
        // early; the surfaces must still be built once, from the error path.
        life.loadTrack('default');
        expect(steps.filter((s) => s === 'build').length).toBe(1);
    });
});
