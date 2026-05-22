import { describe, expect, it } from '@jest/globals';
import Track from '../Track';

/**
 * E11.1 — Track per-layer rendering helpers used by WorldRenderer to
 * composite layers with dynamic alpha so a bridge fades semi-
 * transparent when the local player drives near it from below.
 */

function makeTrack(): Track {
    const stubCtx: any = { canvas: { width: 1000, height: 1000 } };
    return new Track('synth', stubCtx, { width: 1000, height: 1000 }, [[]]);
}

describe('Track.getUsedRenderLayers', () => {
    it('returns [0] for a legacy non-chunked track', () => {
        const track = makeTrack();
        expect(track.getUsedRenderLayers()).toEqual([0]);
    });

    it('returns layers from extras, ascending; omits 0 when primary is suppressed and no layer-0 chunks exist', () => {
        const track = makeTrack();
        track.setSuppressPrimary(true);
        track.setExtraRegions([
            { layer: 2, boundaries: [[[0, 0], [50, 0], [50, 50], [0, 50]]] },
            { layer: 1, boundaries: [[[100, 100], [200, 100], [200, 200], [100, 200]]] },
        ]);
        expect(track.getUsedRenderLayers()).toEqual([1, 2]);
    });

    it('includes 0 when primary not suppressed even if no layer-0 chunks exist', () => {
        const track = makeTrack();
        track.setExtraRegions([
            { layer: 1, boundaries: [[[100, 100], [200, 100], [200, 200], [100, 200]]] },
        ]);
        expect(track.getUsedRenderLayers()).toEqual([0, 1]);
    });
});

describe('Track.distanceToLayerChunks', () => {
    function bridgeOnly(): Track {
        const track = makeTrack();
        track.setSuppressPrimary(true);
        track.setExtraRegions([
            { layer: 1, boundaries: [[[100, 100], [200, 100], [200, 200], [100, 200]]] },
        ]);
        return track;
    }

    it('returns +Infinity when layer has no chunks', () => {
        const track = bridgeOnly();
        expect(track.distanceToLayerChunks(0, 0, 0)).toBe(Infinity);
    });

    it('returns positive distance when point is outside the chunk', () => {
        const track = bridgeOnly();
        // Point at (50, 150) — left of the square [100,200] × [100,200]. Edge at x=100. Distance 50.
        expect(track.distanceToLayerChunks(50, 150, 1)).toBeCloseTo(50, 1);
    });

    it('returns negative distance when point is inside the chunk', () => {
        const track = bridgeOnly();
        // Centre (150, 150) is 50 from every edge → -50.
        expect(track.distanceToLayerChunks(150, 150, 1)).toBeCloseTo(-50, 1);
    });

    it('returns 0 when point is on the chunk boundary', () => {
        const track = bridgeOnly();
        expect(track.distanceToLayerChunks(100, 150, 1)).toBeCloseTo(0, 1);
    });

    it('picks the minimum across multiple chunks of the same layer', () => {
        const track = makeTrack();
        track.setSuppressPrimary(true);
        track.setExtraRegions([
            { layer: 1, boundaries: [
                [[0, 0], [50, 0], [50, 50], [0, 50]],            // ring 1
                [[500, 500], [600, 500], [600, 600], [500, 600]] // ring 2 (closer to the test point below)
            ]},
        ]);
        // Point (450, 550) is 50 from ring 2's left edge, ~707 from ring 1 corner — closer is ring 2.
        expect(track.distanceToLayerChunks(450, 550, 1)).toBeCloseTo(50, 1);
    });
});
