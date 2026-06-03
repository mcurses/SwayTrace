import { describe, expect, it } from '@jest/globals';
import Track from '../Track';

describe('Track.getExtraLayerForRender (E38.3 — fixes day bridge shadow regression)', () => {
    const stubCtx = { canvas: { width: 1, height: 1 } } as unknown as CanvasRenderingContext2D;

    it('returns the per-chunk layer array set via setExtraRegions', () => {
        const t = new Track('test', stubCtx, { width: 2000, height: 2000 }, []);
        t.setExtraRegions([
            { layer: 0, boundaries: [[[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]]] },
            { layer: 1, boundaries: [[[20, 20], [30, 20], [30, 30], [20, 30], [20, 20]]], bridgeOver: true },
            { layer: 1, boundaries: [[[40, 40], [50, 40], [50, 50], [40, 50], [40, 40]]] },
        ]);
        expect(t.getExtraLayerForRender()).toEqual([0, 1, 1]);
    });

    it('legacy unsafe access (track as any).extraLayerForRender is undefined post-E34.2 (regression marker)', () => {
        // ShadowRenderer's `(track as unknown as { extraLayerForRender }).extraLayerForRender`
        // pattern returned undefined after E34.2 moved the field to TrackLayerGeometry,
        // which silently broke daytime bridge shadow projection. This locks down the
        // regression: any caller that wants the per-chunk layer array MUST go through
        // getExtraLayerForRender().
        const t = new Track('test', stubCtx, { width: 2000, height: 2000 }, []);
        t.setExtraRegions([{ layer: 1, boundaries: [[[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]]] }]);
        expect((t as unknown as { extraLayerForRender?: number[] }).extraLayerForRender).toBeUndefined();
    });

    it('empty when no extras are set', () => {
        const t = new Track('test', stubCtx, { width: 2000, height: 2000 }, []);
        expect(t.getExtraLayerForRender()).toEqual([]);
    });
});
