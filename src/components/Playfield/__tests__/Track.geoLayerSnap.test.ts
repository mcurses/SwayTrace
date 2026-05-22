import { describe, expect, it } from '@jest/globals';
import * as fs from 'fs';
import * as path from 'path';
import Track from '../Track';
import { chunkByLayer } from '../../../editor/LayerChunker';
import { EditorPath } from '../../../editor/EditorPath';
import { BezierNode } from '../../../editor/EditorState';
import Vector from '../../../utils/Vector';

/**
 * P018 — geoLayerAt(x, y) snaps the car's layer to whichever chunked
 * region geometrically contains it. Regression: with the polygon-only
 * transition path (P012), a car driving along the centerline could
 * enter another chunk's polygon (via the P011 overlap zone) WITHOUT
 * passing through the tiny transition polygon. Layer stayed wrong,
 * collision used wrong walls, car drove off the end of its chunk.
 *
 * Reproduced from the user's drive recording leave-1779484146844.json:
 * car position (3188, 3236) world, car.layer=0, but geometrically
 * inside the layer-1 chunk of New Track1337.
 */

const NEW_TRACK_1337 = JSON.parse(fs.readFileSync(
    path.join(__dirname, 'fixtures-newTrack1337.json'), 'utf8'));

const EDITOR_TO_WORLD_SCALE = 6;

function makeCarWorld(x: number, y: number, layer = 0) {
    return {
        position: new Vector(x, y),
        angle: 0,
        layer,
        carType: { dimensions: { length: 20, width: 12 } },
        velocity: new Vector(0, 0),
    };
}

function buildNT1337TrackInWorldUnits(): Track {
    const bundle = NEW_TRACK_1337;
    const centerPath = bundle.centerPath as BezierNode[];
    const editorPath = new EditorPath();
    editorPath.setNodes(centerPath);
    const editorSamples = editorPath.resampleWithParams(bundle.resampleN);
    const widthSeries = editorSamples.map((_: any, i: number) =>
        (bundle.widthProfile as number[])[Math.min(bundle.widthProfile.length - 1, i)] ?? 1
    );
    const { extraRegions } = chunkByLayer({
        centerPath,
        samples: editorSamples,
        defaultWidth: bundle.defaultWidth,
        widthProfile: widthSeries,
        seamOverrides: [],
        nodeArcLengthFractions: editorPath.getNodeArcLengthFractions(),
    });
    // Scale region boundaries + strokes to world units (the runtime does
    // this in Game.applyExtraRegions).
    const scaled = extraRegions.map(r => ({
        layer: r.layer,
        boundaries: r.boundaries.map(ring => ring.map((p: any) => [p[0] * EDITOR_TO_WORLD_SCALE, p[1] * EDITOR_TO_WORLD_SCALE] as number[])),
        strokes: r.strokes?.map(line => line.map((p: any) => [p[0] * EDITOR_TO_WORLD_SCALE, p[1] * EDITOR_TO_WORLD_SCALE] as number[])),
    }));
    const stubCtx: any = { canvas: { width: 1, height: 1 } };
    const track = new Track('nt1337', stubCtx, {
        width: bundle.mapSize.width * EDITOR_TO_WORLD_SCALE,
        height: bundle.mapSize.height * EDITOR_TO_WORLD_SCALE,
    }, [[]]);
    track.setSuppressPrimary(true);
    track.setExtraRegions(scaled);
    return track;
}

describe('Track.geoLayerAt — P018 geometric layer snap', () => {
    it('returns null when point is off any chunk', () => {
        const track = buildNT1337TrackInWorldUnits();
        // Way off-map.
        expect(track.geoLayerAt(-100000, -100000)).toBeNull();
    });

    it('returns the containing layer for points inside a chunk', () => {
        const track = buildNT1337TrackInWorldUnits();
        // Node 0 world position (1200, 5418) is squarely in layer 0.
        const layer = track.geoLayerAt(1200, 5418);
        expect(layer).toBe(0);
    });

    it('returns layer 1 for the layer-1 chunk centre (node 7)', () => {
        const track = buildNT1337TrackInWorldUnits();
        // Node 7 world position (6612, 3114).
        const layer = track.geoLayerAt(6612, 3114);
        expect(layer).toBe(1);
    });

    it('REGRESSION: the leave position (3188, 3236) is NOT inside the layer-1 chunk anymore', () => {
        const track = buildNT1337TrackInWorldUnits();
        // Before the P018 fix the chunker mapped samples to nodes
        // uniformly (Math.floor(sFrac * N)) while EditorPath produces
        // arc-length-uniform samples. The mismatch dragged the layer-1
        // chunk away from node 7's world location and into the user's
        // layer-0 driving zone, so the recorder snapped car.layer→1
        // at (3188, 3236) — then the layer-1 walls promptly ejected
        // the car (the glitch-through-wall bug).
        //
        // After the fix the layer-1 chunk sits where it belongs.
        // (3188, 3236) is no longer inside layer 1 (it's actually
        // already off any chunked ribbon — the recorded "leave"
        // position is post-eject — so geoLayerAt returns null).
        expect(track.geoLayerAt(3188, 3236)).not.toBe(1);
        // And node 7 IS correctly inside the layer-1 chunk:
        expect(track.geoLayerAt(6613, 3117)).toBe(1);
    });

    it('higher layer wins in overlap zone (bridge over road)', () => {
        // Synthetic: build a track with two chunks at the same XY,
        // different layers. Higher layer wins.
        const stubCtx: any = { canvas: { width: 1, height: 1 } };
        const track = new Track('synth', stubCtx, { width: 1000, height: 1000 }, [[]]);
        track.setSuppressPrimary(true);
        track.setExtraRegions([
            { layer: 0, boundaries: [[[0, 0], [100, 0], [100, 100], [0, 100]]] },
            { layer: 2, boundaries: [[[20, 20], [80, 20], [80, 80], [20, 80]]] },
        ]);
        // Inside both squares → layer 2 wins (highest).
        expect(track.geoLayerAt(50, 50)).toBe(2);
        // Inside layer 0 only.
        expect(track.geoLayerAt(10, 10)).toBe(0);
    });
});

describe('Track.geoLayerSnapTarget — P019 current-layer-aware snap', () => {
    function buildBridgeOverRoad(): Track {
        const stubCtx: any = { canvas: { width: 1, height: 1 } };
        const track = new Track('synth', stubCtx, { width: 1000, height: 1000 }, [[]]);
        track.setSuppressPrimary(true);
        track.setExtraRegions([
            { layer: 0, boundaries: [[[0, 0], [100, 0], [100, 100], [0, 100]]] },
            { layer: 1, boundaries: [[[20, 20], [80, 20], [80, 80], [20, 80]]] },
        ]);
        return track;
    }

    it('REGRESSION: car on layer 0 driving under the bridge is NOT snapped to layer 1', () => {
        // This was the recorder dump bug: car on the layer-0 road
        // passed XY-under the layer-1 bridge polygon, P018 snapped it
        // up to layer 1, then the bridge's edge wall ejected it.
        const track = buildBridgeOverRoad();
        expect(track.geoLayerSnapTarget(50, 50, 0)).toBeNull();
    });

    it('car on layer 1 (on the bridge) is NOT snapped down to layer 0', () => {
        const track = buildBridgeOverRoad();
        expect(track.geoLayerSnapTarget(50, 50, 1)).toBeNull();
    });

    it('car NOT contained by its current layer DOES snap to the containing layer', () => {
        // Car claims layer 1 but is at an XY only layer 0 covers —
        // it has wandered out of its layer-1 chunk (P018 motivation).
        const track = buildBridgeOverRoad();
        expect(track.geoLayerSnapTarget(10, 10, 1)).toBe(0);
    });

    it('returns null when car is off every chunk', () => {
        const track = buildBridgeOverRoad();
        expect(track.geoLayerSnapTarget(500, 500, 0)).toBeNull();
    });

    it('REGRESSION (NT1337 wallhit): car on layer 0 driving under the bridge stays on layer 0', () => {
        // Recorder dump wallhit-1779487969179.json: at t=9446 the car
        // was at (4756, 3142) driving south on the layer-0 path; the
        // P018 snap pulled it up to layer 1 because the layer-1 bridge
        // polygon also covers this XY (intersection). It then drove
        // ~1s further south on layer 1 and bonked the bridge's edge
        // wall at (4873, 4198).
        const track = buildNT1337TrackInWorldUnits();
        const snapAtCrossing = track.geoLayerSnapTarget(4756, 3142, 0);
        // If layer 0 contains this XY → null. Otherwise → must not be 1
        // (the broken-promotion case). Either outcome leaves the car on
        // layer 0 across the next collision check.
        if (snapAtCrossing !== null) {
            expect(snapAtCrossing).not.toBe(1);
        }
    });
});
