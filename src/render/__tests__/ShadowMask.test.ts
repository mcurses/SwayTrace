/**
 * E49 S49.1 — ShadowMask monotonic-darken contract (mechanism level).
 *
 * Node test env (no jsdom canvas): a recording mock ctx observes the
 * compositing op + fill calls so we can assert the contract without
 * rasterising. The PIXEL-level monotonic invariant (overlaps never lighten)
 * is locked separately by Playwright probe 30 against a real canvas.
 *
 * What we guard here:
 *   - every caster is filled with `source-over` (never a winding-sensitive
 *     accumulation that could cancel across casters),
 *   - filled black,
 *   - exactly ONE fill per caster — N casters → N fills, so a regression that
 *     re-batches distinct casters into a single fill is caught,
 *   - clipTo uses `destination-in`.
 */

import { describe, expect, it, jest } from '@jest/globals';
import { ShadowMask } from '../ShadowMask';

interface FillEvent { op: string; style: string }

function makeRecordingCtx() {
    const fills: FillEvent[] = [];
    const drawImages: string[] = [];
    const ctx = {
        fillStyle: '',
        globalCompositeOperation: 'source-over',
        fill: jest.fn(function (this: typeof ctx, _path?: unknown) {
            fills.push({ op: this.globalCompositeOperation, style: String(this.fillStyle) });
        }),
        drawImage: jest.fn(function (this: typeof ctx) {
            drawImages.push(this.globalCompositeOperation);
        }),
    };
    return { ctx: ctx as unknown as CanvasRenderingContext2D, fills, drawImages };
}

// Path2D doesn't exist in the node env; the mock ctx ignores the arg, so a
// plain sentinel per caster is enough to distinguish "how many fills".
const caster = (id: number) => ({ id } as unknown as Path2D);

describe('ShadowMask — monotonic-darken contract (E49)', () => {
    it('fills each caster with a single source-over black fill', () => {
        const { ctx, fills } = makeRecordingCtx();
        const mask = new ShadowMask(ctx);

        mask.addCaster(caster(1));

        expect(fills).toHaveLength(1);
        expect(fills[0].op).toBe('source-over');
        expect(fills[0].style).toBe('#000');
    });

    it('unions N distinct casters as N separate fills (never one batched fill)', () => {
        const { ctx, fills } = makeRecordingCtx();
        const mask = new ShadowMask(ctx);

        mask.addCasters([caster(1), caster(2), caster(3), caster(4)]);

        // The whole point: distinct casters are NOT merged into one fill.
        // Re-batching (the legacy bug) would make this 1.
        expect(fills).toHaveLength(4);
        for (const f of fills) {
            expect(f.op).toBe('source-over');
            expect(f.style).toBe('#000');
        }
    });

    it('honours a custom shadow colour', () => {
        const { ctx, fills } = makeRecordingCtx();
        const mask = new ShadowMask(ctx, '#123456');
        mask.addCaster(caster(1));
        expect(fills[0].style).toBe('#123456');
    });

    it('clips to the road shape with destination-in', () => {
        const { ctx, drawImages } = makeRecordingCtx();
        const mask = new ShadowMask(ctx);
        mask.addCaster(caster(1));
        mask.clipTo({} as unknown as CanvasImageSource, 10, 20);
        expect(drawImages).toEqual(['destination-in']);
    });

    it('clips to a path (blob silhouettes) with a single destination-in fill', () => {
        const { ctx, fills } = makeRecordingCtx();
        const mask = new ShadowMask(ctx);
        mask.addCaster(caster(1));            // 1 source-over fill (the caster)
        mask.clipToPath(caster(2));           // 1 destination-in fill (the clip)
        expect(fills).toHaveLength(2);
        expect(fills[0].op).toBe('source-over');
        expect(fills[1].op).toBe('destination-in');
    });

    it('re-asserts source-over before every caster (a prior destination-in cannot leak in)', () => {
        const { ctx, fills } = makeRecordingCtx();
        const mask = new ShadowMask(ctx);
        // Simulate the op being left in a non-default state by an earlier step.
        (ctx as unknown as { globalCompositeOperation: string }).globalCompositeOperation = 'destination-in';
        mask.addCaster(caster(1));
        expect(fills[0].op).toBe('source-over');
    });
});
