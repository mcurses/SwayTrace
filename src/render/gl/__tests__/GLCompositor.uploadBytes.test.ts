/**
 * E62.7 — how many bytes go to the GPU per frame, by what they are.
 * On a phone the upload, not the draw, is the likely cost of the GL path.
 */
import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';
import { GLCompositor } from '../GLCompositor';
import { GLCompositeChain } from '../GLCompositeChain';
import { createFakeGLCanvas, type FakeGLCanvas } from '../testing/fakeWebGL2';
import { installFakeDocument } from '../testing/fakeDocument';

let canvas: FakeGLCanvas;
let removeDocument: () => void = () => undefined;
beforeEach(() => {
    canvas = createFakeGLCanvas();
    // First canvas asked for is the compositor's GL canvas; later ones are 2D scratch canvases.
    let handedOut = 0;
    const noop = (): void => undefined;
    const ctx2d = { setTransform: noop, clearRect: noop, globalAlpha: 1, globalCompositeOperation: 'source-over' };
    removeDocument = installFakeDocument(() => (handedOut++ === 0 ? canvas : { width: 0, height: 0, getContext: () => ctx2d }));
});
afterEach(() => { removeDocument(); });

const rect = { x: 0, y: 0, w: 10, h: 10 };
const src = (width: number, height: number) => ({ width, height }) as HTMLCanvasElement;

describe('GPU upload bytes per frame (E62.7)', () => {
    it('counts width x height x 4 under the kind the draw names', () => {
        const c = new GLCompositor();
        c.begin(800, 600);
        c.drawTexture(src(1024, 1024), rect, 1, 'source-over', 'trailTile');
        c.drawTexture(src(1024, 512), rect, 1, 'source-over', 'trailTile');
        c.drawTexture(src(2000, 1000), rect, 1, 'source-over', 'roadSurface');
        c.drawTexture(src(10, 10), rect, 1);
        expect(c.getUploadBytesThisFrame()).toEqual({
            trailTile: 1024 * 1024 * 4 + 1024 * 512 * 4,
            scratch: 0,
            roadSurface: 2000 * 1000 * 4,
            lighting: 0,
            shadow: 0,
            other: 400,
        });
    });

    it('an unchanged source costs nothing in the next frame; a repainted one costs again', () => {
        const c = new GLCompositor();
        const tile = src(1024, 1024);
        c.begin(800, 600);
        c.drawTexture(tile, rect, 1, 'source-over', 'trailTile');
        c.end();
        c.begin(800, 600);
        c.drawTexture(tile, rect, 1, 'source-over', 'trailTile');
        expect(c.getUploadBytesThisFrame().trailTile).toBe(0);
        c.end();
        c.markDirty(tile);
        c.begin(800, 600);
        c.drawTexture(tile, rect, 1, 'source-over', 'trailTile');
        expect(c.getUploadBytesThisFrame().trailTile).toBe(1024 * 1024 * 4);
    });

    it('the chain names its own uploads: scratch batches and the lit overlay', () => {
        const chain = new GLCompositeChain();
        expect(chain.begin(800, 600)).toBe(true);
        chain.scratchCtx('source-over');
        chain.flushScratch();
        chain.drawCanvas(src(64, 64), rect, 1, 'source-over', 'roadSurface');
        chain.litOverlayDrawLit(src(2048, 1163), rect);
        expect(chain.getUploadBytesThisFrame()).toMatchObject({
            scratch: 800 * 600 * 4,
            roadSurface: 64 * 64 * 4,
            lighting: 2048 * 1163 * 4,
        });
    });
});
