import { describe, expect, it, beforeEach } from '@jest/globals';
import { EditorViewport } from '../EditorViewport';

(globalThis as any).requestAnimationFrame ??= () => 0;
(globalThis as any).cancelAnimationFrame ??= () => {};

function makeCanvas(): HTMLCanvasElement {
    // Minimal stub — EditorViewport needs addEventListener, width, height.
    const c: any = {
        width: 800,
        height: 600,
        addEventListener: () => {},
        removeEventListener: () => {},
        getBoundingClientRect: () => ({ left: 0, top: 0, right: 800, bottom: 600, width: 800, height: 600 }),
    };
    return c as HTMLCanvasElement;
}

describe('EditorViewport.zoomBy', () => {
    let vp: EditorViewport;
    let canvas: HTMLCanvasElement;
    beforeEach(() => {
        canvas = makeCanvas();
        vp = new EditorViewport(canvas);
    });

    it('keeps the world point under the cursor fixed when zooming', () => {
        const cursorScreen = { x: 400, y: 300 };
        const before = vp.screenToWorld(cursorScreen.x, cursorScreen.y);
        vp.zoomBy(2.0, cursorScreen.x, cursorScreen.y);
        const after = vp.screenToWorld(cursorScreen.x, cursorScreen.y);
        expect(after.x).toBeCloseTo(before.x, 4);
        expect(after.y).toBeCloseTo(before.y, 4);
    });

    it('clamps scale to MIN', () => {
        vp.zoomBy(0.001, 100, 100);
        expect(vp.getTransform().scale).toBeGreaterThanOrEqual(0.05);
    });

    it('clamps scale to MAX', () => {
        vp.zoomBy(1000, 100, 100);
        expect(vp.getTransform().scale).toBeLessThanOrEqual(4);
    });

    it('reset() puts scale back to 1 and centers the map', () => {
        vp.setTransform({ scale: 0.3, x: -123, y: 456 });
        vp.reset({ width: 4000, height: 2000 });
        expect(vp.getTransform().scale).toBe(1);
        // Map centre (2000, 1000) should appear at canvas centre (400, 300).
        const screen = vp.worldToScreen(2000, 1000);
        expect(screen.x).toBeCloseTo(400, 4);
        expect(screen.y).toBeCloseTo(300, 4);
    });
});

describe('EditorViewport.fitToView', () => {
    it('frames the supplied bounds with padding', () => {
        const canvas = makeCanvas();
        const vp = new EditorViewport(canvas);
        vp.fitToView({ minX: 100, minY: 100, maxX: 900, maxY: 700 }, 50);
        const tl = vp.worldToScreen(100, 100);
        const br = vp.worldToScreen(900, 700);
        // Padding 50 each side; framed region is the whole bounds.
        expect(tl.x).toBeGreaterThanOrEqual(40);
        expect(tl.y).toBeGreaterThanOrEqual(40);
        expect(br.x).toBeLessThanOrEqual(760);
        expect(br.y).toBeLessThanOrEqual(560);
    });

    // S63.10 — the track is framed in the space the editor's panels leave free.
    it('keeps the bounds inside the space the panels leave free', () => {
        const vp = new EditorViewport(makeCanvas());
        const insets = { top: 100, right: 250, bottom: 20, left: 60 };
        vp.fitToView({ minX: 0, minY: 0, maxX: 1000, maxY: 1000 }, 0, insets);
        const tl = vp.worldToScreen(0, 0);
        const br = vp.worldToScreen(1000, 1000);
        expect(tl.x).toBeGreaterThanOrEqual(60 - 1e-6);
        expect(tl.y).toBeGreaterThanOrEqual(100 - 1e-6);
        expect(br.x).toBeLessThanOrEqual(800 - 250 + 1e-6);
        expect(br.y).toBeLessThanOrEqual(600 - 20 + 1e-6);
    });

    it('ignores the panels when they would leave too little room', () => {
        const withInsets = new EditorViewport(makeCanvas());
        const plain = new EditorViewport(makeCanvas());
        const bounds = { minX: 0, minY: 0, maxX: 1000, maxY: 1000 };
        withInsets.fitToView(bounds, 0, { top: 0, right: 700, bottom: 0, left: 0 });
        plain.fitToView(bounds, 0);
        expect(withInsets.getTransform()).toEqual(plain.getTransform());
    });
});
