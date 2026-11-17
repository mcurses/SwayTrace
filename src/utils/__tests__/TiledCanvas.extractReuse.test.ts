/**
 * E62.7 — the ramp renderer copies the trail under a ramp into a canvas
 * every frame. It used to create a new canvas each time; it now hands
 * the same one back in.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, jest } from '@jest/globals';
import TiledCanvas from '../TiledCanvas';

interface FakeCanvas { width: number; height: number; sizeSets: number; ctx: Record<string, jest.Mock>; getContext: () => unknown }
let created: FakeCanvas[] = [];

function makeFakeCanvas(): FakeCanvas {
    const ctx = {
        save: jest.fn(), restore: jest.fn(), setTransform: jest.fn(), fillRect: jest.fn(),
        drawImage: jest.fn(), clearRect: jest.fn(),
    };
    let w = 0, h = 0;
    const fake = {
        sizeSets: 0, ctx, getContext: () => ctx,
        get width() { return w; }, set width(v: number) { w = v; fake.sizeSets++; },
        get height() { return h; }, set height(v: number) { h = v; fake.sizeSets++; },
    };
    created.push(fake);
    return fake;
}

beforeAll(() => { (globalThis as Record<string, unknown>).document = { createElement: () => makeFakeCanvas() }; });
afterAll(() => { delete (globalThis as Record<string, unknown>).document; });
beforeEach(() => { created = []; });

function painted(): TiledCanvas {
    const tc = new TiledCanvas(2500, 1500, 1024);
    tc.paint({ x: 0, y: 0, w: 10, h: 10 }, () => undefined);
    return tc;
}

describe('TiledCanvas.extractRegionAsCanvas with a canvas to reuse (E62.7)', () => {
    it('draws into the canvas it is given and creates none', () => {
        const tc = painted();
        const scratch = makeFakeCanvas() as unknown as HTMLCanvasElement;
        const before = created.length;
        const out = tc.extractRegionAsCanvas(100, 50, 300.4, 200.2, scratch);
        expect(out).toBe(scratch);
        expect(created.length).toBe(before);
        expect([scratch.width, scratch.height]).toEqual([301, 201]);
    });

    it('same size as last time: the canvas is wiped, not reallocated, and gets the same draw calls as a fresh one', () => {
        const tc = painted();
        const scratch = makeFakeCanvas();
        tc.extractRegionAsCanvas(100, 50, 300, 200, scratch as unknown as HTMLCanvasElement);
        const sizeSets = scratch.sizeSets;
        scratch.ctx.drawImage.mockClear();
        tc.extractRegionAsCanvas(100, 50, 300, 200, scratch as unknown as HTMLCanvasElement);
        expect(scratch.sizeSets).toBe(sizeSets);
        expect(scratch.ctx.clearRect.mock.calls).toEqual([[0, 0, 300, 200]]);

        const fresh = tc.extractRegionAsCanvas(100, 50, 300, 200)!;
        const freshCtx = (fresh as unknown as FakeCanvas).ctx;
        expect(scratch.ctx.drawImage.mock.calls).toEqual(freshCtx.drawImage.mock.calls);
    });

    it('a different size resizes the canvas (which also wipes it)', () => {
        const tc = painted();
        const scratch = makeFakeCanvas();
        tc.extractRegionAsCanvas(0, 0, 300, 200, scratch as unknown as HTMLCanvasElement);
        tc.extractRegionAsCanvas(0, 0, 120, 80, scratch as unknown as HTMLCanvasElement);
        expect([scratch.width, scratch.height]).toEqual([120, 80]);
        expect(scratch.ctx.clearRect.mock.calls.length).toBe(0);
    });

    it('without a canvas to reuse it still creates one (unchanged)', () => {
        const tc = painted();
        const before = created.length;
        expect(tc.extractRegionAsCanvas(0, 0, 300, 200)).not.toBeNull();
        expect(created.length).toBe(before + 1);
    });
});
