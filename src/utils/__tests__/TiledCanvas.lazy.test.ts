/**
 * S43.2 — TiledCanvas lazy tile allocation.
 *
 * The constructor must not allocate tile canvases; a tile's backing
 * canvas is created on first paint() touch. Read paths (drawTo,
 * extractRegionAsCanvas, fadeOut, overlayImage, getMemoryInfo) iterate
 * only allocated tiles and never allocate.
 *
 * Node test env: document.createElement('canvas') is stubbed with a
 * recording fake.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it, jest } from '@jest/globals';
import TiledCanvas from '../TiledCanvas';

interface FakeCanvas {
    width: number;
    height: number;
    __ctx: Record<string, unknown>;
    getContext: (kind: string) => unknown;
}

let created: FakeCanvas[] = [];

function makeFakeCanvas(): FakeCanvas {
    const ctx: Record<string, unknown> = {
        save: jest.fn(),
        restore: jest.fn(),
        setTransform: jest.fn(),
        fillRect: jest.fn(),
        drawImage: jest.fn(),
        fillStyle: '',
        globalAlpha: 1,
        globalCompositeOperation: 'source-over',
    };
    const fake: FakeCanvas = {
        width: 0,
        height: 0,
        __ctx: ctx,
        getContext: () => ctx,
    };
    created.push(fake);
    return fake;
}

beforeAll(() => {
    (globalThis as Record<string, unknown>).document = {
        createElement: (tag: string) => {
            if (tag !== 'canvas') throw new Error(`unexpected createElement(${tag})`);
            return makeFakeCanvas();
        },
    };
});

afterAll(() => {
    delete (globalThis as Record<string, unknown>).document;
});

beforeEach(() => {
    created = [];
});

describe('TiledCanvas lazy allocation (S43.2)', () => {
    it('constructor allocates zero tile canvases', () => {
        const tc = new TiledCanvas(5000, 4000, 1024);
        expect(created.length).toBe(0);
        const info = tc.getMemoryInfo();
        expect(info.allocatedTiles).toBe(0);
        expect(info.capacityTiles).toBe(5 * 4);
        expect(info.bytes).toBe(0);
    });

    it('paint() allocates only the touched tiles, with correct edge sizes', () => {
        const tc = new TiledCanvas(2500, 1500, 1024); // 3 × 2 grid
        // Touch the top-left corner only.
        tc.paint({ x: 10, y: 10, w: 50, h: 50 }, () => undefined);
        expect(tc.getMemoryInfo().allocatedTiles).toBe(1);
        expect(created[0].width).toBe(1024);
        expect(created[0].height).toBe(1024);
        // Touch the bottom-right corner: edge tile is 452 × 476.
        tc.paint({ x: 2400, y: 1400, w: 50, h: 50 }, () => undefined);
        expect(tc.getMemoryInfo().allocatedTiles).toBe(2);
        expect(created[1].width).toBe(2500 - 2 * 1024);
        expect(created[1].height).toBe(1500 - 1024);
        // Re-painting the same region allocates nothing new.
        tc.paint({ x: 10, y: 10, w: 50, h: 50 }, () => undefined);
        expect(tc.getMemoryInfo().allocatedTiles).toBe(2);
    });

    it('paint() runs the painter once per touched tile with world-space transform', () => {
        const tc = new TiledCanvas(2500, 1500, 1024);
        const painter = jest.fn();
        // Spans tiles (0,0) and (1,0) horizontally.
        tc.paint({ x: 1000, y: 10, w: 100, h: 20 }, painter);
        expect(painter).toHaveBeenCalledTimes(2);
        const t0 = created[0].__ctx.setTransform as jest.Mock;
        expect(t0).toHaveBeenCalledWith(1, 0, 0, 1, -0, -0);
        const t1 = created[1].__ctx.setTransform as jest.Mock;
        expect(t1).toHaveBeenCalledWith(1, 0, 0, 1, -1024, -0);
    });

    it('drawTo blits only allocated tiles at their world offsets and never allocates', () => {
        const tc = new TiledCanvas(2500, 1500, 1024);
        tc.paint({ x: 1030, y: 10, w: 10, h: 10 }, () => undefined); // tile (1,0) only
        const target = { drawImage: jest.fn() };
        tc.drawTo(target as unknown as CanvasRenderingContext2D, 0, 0, 2500, 1500);
        expect(target.drawImage).toHaveBeenCalledTimes(1);
        expect(target.drawImage).toHaveBeenCalledWith(created[0], 1024, 0, 1024, 1024);
        expect(tc.getMemoryInfo().allocatedTiles).toBe(1);
    });

    it('fadeOut touches only allocated tiles and never allocates', () => {
        const tc = new TiledCanvas(2500, 1500, 1024);
        tc.paint({ x: 0, y: 0, w: 10, h: 10 }, () => undefined);
        tc.fadeOut(0.1);
        expect(created.length).toBe(1);
        expect((created[0].__ctx.fillRect as jest.Mock).mock.calls.length).toBeGreaterThan(0);
    });

    it('extractRegionAsCanvas composes allocated tiles only (plus the output canvas)', () => {
        const tc = new TiledCanvas(2500, 1500, 1024);
        tc.paint({ x: 0, y: 0, w: 10, h: 10 }, () => undefined);
        const before = created.length; // 1 tile
        const out = tc.extractRegionAsCanvas(0, 0, 2048, 1024);
        expect(out).not.toBeNull();
        // Exactly one new canvas: the output. No tile allocation.
        expect(created.length).toBe(before + 1);
        const outCtx = created[created.length - 1].__ctx;
        expect((outCtx.drawImage as jest.Mock).mock.calls.length).toBe(1);
    });

    it('getContentBounds still tracks painted bounds with lazy tiles', () => {
        const tc = new TiledCanvas(2500, 1500, 1024);
        expect(tc.getContentBounds()).toBeNull();
        tc.paint({ x: 100, y: 200, w: 50, h: 60 }, () => undefined);
        const b = tc.getContentBounds();
        expect(b).not.toBeNull();
        expect(b![0]).toBeLessThanOrEqual(100);
        expect(b![2]).toBeGreaterThanOrEqual(150);
    });

    it('forEachAllocatedTile visits allocated tiles with their origins', () => {
        const tc = new TiledCanvas(2500, 1500, 1024);
        tc.paint({ x: 1030, y: 1030, w: 10, h: 10 }, () => undefined); // tile (1,1)
        const visits: Array<[number, number]> = [];
        tc.forEachAllocatedTile((tile, ox, oy) => {
            expect(tile).toBe(created[0] as unknown as HTMLCanvasElement);
            visits.push([ox, oy]);
        });
        expect(visits).toEqual([[1024, 1024]]);
    });
});
