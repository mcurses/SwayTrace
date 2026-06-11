/**
 * P126 — lamp halo glow sprites are baked once and reused; the
 * per-frame context never builds a radial gradient.
 *
 * Node test env (no jsdom): we stub `document.createElement('canvas')`
 * with a recording fake so sprite construction is observable.
 */

import { afterAll, beforeAll, describe, expect, it, jest } from '@jest/globals';
import { StreetLampRenderer } from '../StreetLampRenderer';

function makeFakeCtx(record: { radialGradients: number; drawnImages: unknown[] }) {
    const grad = { addColorStop: jest.fn() };
    return {
        fillStyle: '',
        strokeStyle: '',
        lineWidth: 0,
        globalAlpha: 1,
        globalCompositeOperation: 'source-over',
        save: jest.fn(),
        restore: jest.fn(),
        beginPath: jest.fn(),
        arc: jest.fn(),
        fill: jest.fn(),
        stroke: jest.fn(),
        fillRect: jest.fn(),
        setTransform: jest.fn(),
        createRadialGradient: jest.fn(() => {
            record.radialGradients++;
            return grad;
        }),
        drawImage: jest.fn((img: unknown) => {
            record.drawnImages.push(img);
        }),
    } as unknown as CanvasRenderingContext2D;
}

const offscreenRecord = { radialGradients: 0 };

beforeAll(() => {
    // Minimal document stub: each sprite canvas gets its own recording
    // 2d context so we can count offscreen gradient bakes separately
    // from the frame context.
    (globalThis as Record<string, unknown>).document = {
        createElement: (tag: string) => {
            if (tag !== 'canvas') throw new Error(`unexpected createElement(${tag})`);
            const sctx = {
                fillStyle: '',
                fillRect: () => undefined,
                createRadialGradient: () => {
                    offscreenRecord.radialGradients++;
                    return { addColorStop: () => undefined };
                },
            };
            return { width: 0, height: 0, getContext: () => sctx };
        },
    };
});

afterAll(() => {
    delete (globalThis as Record<string, unknown>).document;
});

const LAMP = {
    x: 100, y: 50, bulbHeight: 12, roadLayer: 0,
} as unknown as import('../../decor/streetLamps').StreetLamp;

describe('StreetLampRenderer glow sprite cache (P126)', () => {
    it('drawStreetLampsAtLayer never builds a gradient on the frame ctx and reuses one sprite across frames', () => {
        const renderer = new StreetLampRenderer(null);
        const record = { radialGradients: 0, drawnImages: [] as unknown[] };
        const ctx = makeFakeCtx(record);
        const before = offscreenRecord.radialGradients;

        // Two frames, two lamps each → 4 glow draws, night fully on.
        const lamps = [LAMP, { ...LAMP, x: 300 } as typeof LAMP];
        renderer.drawStreetLampsAtLayer(ctx, lamps, 1, 1.0);
        renderer.drawStreetLampsAtLayer(ctx, lamps, 1, 1.0);

        expect(record.radialGradients).toBe(0);
        expect(record.drawnImages.length).toBe(4);
        // All four draws blit the SAME cached sprite canvas.
        expect(new Set(record.drawnImages).size).toBe(1);
        // The offscreen bake ran exactly once for this radius.
        expect(offscreenRecord.radialGradients - before).toBe(1);
    });

    it('drawStreetLamps (legacy pass) uses its own cached sprite, also gradient-free per frame', () => {
        const renderer = new StreetLampRenderer(null);
        const record = { radialGradients: 0, drawnImages: [] as unknown[] };
        const ctx = makeFakeCtx(record);
        const before = offscreenRecord.radialGradients;

        renderer.drawStreetLamps(ctx, [LAMP], 1.0, 0.67, 800, 600, 0, 0);
        renderer.drawStreetLamps(ctx, [LAMP], 1.0, 0.67, 800, 600, 0, 0);

        expect(record.radialGradients).toBe(0);
        expect(record.drawnImages.length).toBe(2);
        expect(new Set(record.drawnImages).size).toBe(1);
        expect(offscreenRecord.radialGradients - before).toBe(1);
    });

    it('skips the glow entirely during the day (nightStrength below threshold)', () => {
        const renderer = new StreetLampRenderer(null);
        const record = { radialGradients: 0, drawnImages: [] as unknown[] };
        const ctx = makeFakeCtx(record);

        renderer.drawStreetLampsAtLayer(ctx, [LAMP], 1, 0.05);

        expect(record.drawnImages.length).toBe(0);
    });
});
