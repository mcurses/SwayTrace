import { describe, expect, it } from '@jest/globals';
import Track from '../Track';
import Vector from '../../../utils/Vector';

// Minimal Car stub for collision input
function makeCar(x: number, y: number, layer: number) {
    return {
        position: new Vector(x, y),
        layer,
        carType: { dimensions: { length: 40 } },
    };
}

// 100x100 box, centred at (200,200) — a "primary" track on layer 0
const layer0Box: number[][][] = [[
    [150, 150], [250, 150], [250, 250], [150, 250], [150, 150]
]];

// 100x100 box at (1000,1000) — a separate region on layer 1
const layer1Box: number[][][] = [[
    [950, 950], [1050, 950], [1050, 1050], [950, 1050], [950, 950]
]];

describe('Track per-layer collision (E07.2)', () => {
    function buildTrack(): any {
        // Track's constructor takes a CanvasRenderingContext2D that it only uses
        // for an early draw call; we pass a stub.
        const stubCtx = { canvas: { width: 1, height: 1 } } as any;
        const t: any = new Track('test', stubCtx, { width: 2000, height: 2000 }, layer0Box);
        // Don't actually invoke setBounds (it calls draw); construct fields directly.
        t.boundaries = layer0Box;
        t.ringAreas = [0];
        t.outerIndex = 0;
        t.inwardSign = [1];
        return t;
    }

    it('layer-0 car hits the layer-0 box wall', () => {
        const track = buildTrack();
        // Car at the edge of the layer-0 box
        const hit = track.getWallHit(makeCar(155, 200, 0));
        expect(hit).not.toBeNull();
    });

    it('layer-1 car at the same position misses (layer-1 has no boundaries by default)', () => {
        const track = buildTrack();
        const hit = track.getWallHit(makeCar(155, 200, 1));
        expect(hit).toBeNull();
    });

    it('after setExtraRegions, layer-1 car hits the layer-1 box', () => {
        const track = buildTrack();
        track.setExtraRegions([{ layer: 1, boundaries: layer1Box }]);
        // Car at the edge of the layer-1 box
        const hit = track.getWallHit(makeCar(955, 1000, 1));
        expect(hit).not.toBeNull();
    });

    it('after setExtraRegions, layer-0 car at the layer-1 box position misses', () => {
        const track = buildTrack();
        track.setExtraRegions([{ layer: 1, boundaries: layer1Box }]);
        const hit = track.getWallHit(makeCar(955, 1000, 0));
        expect(hit).toBeNull();
    });
});
