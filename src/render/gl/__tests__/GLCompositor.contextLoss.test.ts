/**
 * E62.6 — a phone takes the graphics context away now and then (tab
 * switch, memory pressure). The compositor used to give up for the rest
 * of the session at the second loss.
 */
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { GLCompositor } from '../GLCompositor';
import { createFakeGLCanvas, type FakeGLCanvas } from '../testing/fakeWebGL2';
import { installFakeDocument } from '../testing/fakeDocument';
import { liveDebug, type DebugEvent } from '../../../debug/LiveDebugStream';

let canvas: FakeGLCanvas;
let clock = 0;
let events: DebugEvent[] = [];
let removeDocument: () => void = () => undefined;

beforeEach(() => {
    canvas = createFakeGLCanvas();
    clock = 0;
    events = [];
    removeDocument = installFakeDocument(() => canvas);
    jest.spyOn(liveDebug, 'enabled').mockReturnValue(true);
    jest.spyOn(liveDebug, 'emit').mockImplementation((ev: DebugEvent) => { events.push(ev); });
});
afterEach(() => { removeDocument(); jest.restoreAllMocks(); });

const source = { width: 64, height: 32 } as HTMLCanvasElement;
function drawOneFrame(c: GLCompositor): boolean {
    if (!c.begin(800, 600)) return false;
    c.drawTexture(source, { x: 0, y: 0, w: 64, h: 32 }, 1);
    c.end();
    return true;
}
function loseAndRestore(atMs: number): void {
    clock = atMs;
    canvas.fire('webglcontextlost');
    canvas.fire('webglcontextrestored');
}

describe('GLCompositor and a lost graphics context (E62.6)', () => {
    it('draws through GL, stops while the context is lost, and draws again after the restore', () => {
        const c = new GLCompositor({ now: () => clock });
        expect(drawOneFrame(c)).toBe(true);
        expect(canvas.fire('webglcontextlost').defaultPrevented).toBe(true);
        expect(c.isSupported()).toBe(false);
        expect(drawOneFrame(c)).toBe(false);
        canvas.fire('webglcontextrestored');
        expect(c.isSupported()).toBe(true);
        expect(drawOneFrame(c)).toBe(true);
    });

    it('uploads its textures again after a restore', () => {
        const c = new GLCompositor({ now: () => clock });
        drawOneFrame(c);
        drawOneFrame(c);
        const uploadsBefore = canvas.count('texImage2D');
        loseAndRestore(1000);
        drawOneFrame(c);
        expect(c.getTextureUploadsThisFrame()).toBe(1);
        // One for the white helper texture rebuilt by the restore, one for the source.
        expect(canvas.count('texImage2D') - uploadsBefore).toBe(2);
    });

    it('two losses in a session do not end the GL path', () => {
        const c = new GLCompositor({ now: () => clock });
        loseAndRestore(1000);
        loseAndRestore(600_000);
        expect(c.hasFailedPermanently()).toBe(false);
        expect(drawOneFrame(c)).toBe(true);
    });

    it('a loss every few minutes for an hour keeps the GL path', () => {
        const c = new GLCompositor({ now: () => clock });
        for (let i = 1; i <= 20; i++) loseAndRestore(i * 180_000);
        expect(c.hasFailedPermanently()).toBe(false);
        expect(drawOneFrame(c)).toBe(true);
    });

    it('five losses within ten seconds end the GL path for good', () => {
        const c = new GLCompositor({ now: () => clock });
        for (let i = 0; i < 4; i++) loseAndRestore(i * 2000);
        expect(c.hasFailedPermanently()).toBe(false);
        loseAndRestore(8000);
        expect(c.hasFailedPermanently()).toBe(true);
        expect(c.isPermanentlyUnusable()).toBe(true);
        expect(drawOneFrame(c)).toBe(false);
    });

    it('writes every loss and restore to the debug stream', () => {
        const c = new GLCompositor({ now: () => clock });
        loseAndRestore(1000);
        expect(events.map((e) => e.kind)).toEqual(['glContextLost', 'glContextRestored']);
        expect(events[0]).toMatchObject({ which: 'compositor', lossesInWindow: 1, permanent: false });
        for (let i = 0; i < 4; i++) loseAndRestore(2000 + i * 500);
        const last = events.filter((e) => e.kind === 'glContextLost').pop();
        expect(last).toMatchObject({ lossesInWindow: 5, permanent: true });
        // No restore event once it has given up.
        expect(events[events.length - 1].kind).toBe('glContextLost');
        expect(c.hasFailedPermanently()).toBe(true);
    });
});
