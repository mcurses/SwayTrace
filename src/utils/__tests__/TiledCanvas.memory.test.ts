/**
 * S43.1 — TiledCanvas.getMemoryInfo (allocated vs capacity).
 *
 * Node test env: stub document.createElement('canvas') with fake
 * canvases that record dimensions. The 2d context is a loose recording
 * stub — TiledCanvas only calls save/restore/setTransform + painter.
 */

import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import TiledCanvas from '../TiledCanvas';

let createdCanvases: Array<{ width: number; height: number }> = [];

beforeAll(() => {
    (globalThis as Record<string, unknown>).document = {
        createElement: (tag: string) => {
            if (tag !== 'canvas') throw new Error(`unexpected createElement(${tag})`);
            const fake = {
                width: 0,
                height: 0,
                getContext: () => ({
                    save: () => undefined,
                    restore: () => undefined,
                    setTransform: () => undefined,
                    fillRect: () => undefined,
                    drawImage: () => undefined,
                    fillStyle: '',
                    globalAlpha: 1,
                    globalCompositeOperation: 'source-over',
                }),
            };
            createdCanvases.push(fake);
            return fake;
        },
    };
});

afterAll(() => {
    delete (globalThis as Record<string, unknown>).document;
});

describe('TiledCanvas.getMemoryInfo (S43.1)', () => {
    it('reports capacity tiles and allocated bytes for the grid', () => {
        createdCanvases = [];
        const tc = new TiledCanvas(2500, 1500, 1024); // 3 × 2 grid
        const info = tc.getMemoryInfo();
        expect(info.capacityTiles).toBe(6);
        // Pre-S43.2 the grid is eager: allocated === capacity.
        // Post-S43.2 a fresh canvas has zero allocated tiles.
        expect(info.allocatedTiles).toBeLessThanOrEqual(6);
        expect(info.bytes).toBe(
            createdCanvases.reduce((sum, c) => sum + c.width * c.height * 4, 0),
        );
    });

    it('bytes reflect edge tiles being smaller than tileSize', () => {
        createdCanvases = [];
        const tc = new TiledCanvas(1500, 1024, 1024); // tiles: 1024 + 476 wide
        tc.paint({ x: 0, y: 0, w: 1500, h: 1024 }, () => undefined);
        const info = tc.getMemoryInfo();
        expect(info.allocatedTiles).toBe(2);
        expect(info.bytes).toBe((1024 * 1024 + 476 * 1024) * 4);
    });
});
