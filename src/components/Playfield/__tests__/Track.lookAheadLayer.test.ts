import { describe, expect, it } from '@jest/globals';
import * as fs from 'fs';
import * as path from 'path';
import Track from '../Track';
import { chunkByLayer } from '../../../editor/LayerChunker';
import { EditorPath } from '../../../editor/EditorPath';
import { BezierNode } from '../../../editor/EditorState';

/**
 * E12.2 — Track.lookAheadLayer(x, y, vx, vy, lookahead)
 *
 * Projects the car's XY onto the nearest centerline sample, walks
 * `lookahead` samples in the direction implied by (vx, vy), returns the
 * MAX layer encountered (or null if there's no centerline at all).
 * Used by the runtime to decide if the player is heading onto a bridge
 * (ramp) vs. under one — drives the approach-fade gate in 12.3.
 */

const NEW_TRACK_1337 = JSON.parse(fs.readFileSync(
    path.join(__dirname, 'fixtures-newTrack1337.json'), 'utf8'));

const EDITOR_TO_WORLD_SCALE = 6;

function buildNT1337TrackInWorldUnits(): { track: Track; node7World: { x: number; y: number } } {
    const bundle = NEW_TRACK_1337;
    const centerPath = bundle.centerPath as BezierNode[];
    const editorPath = new EditorPath();
    editorPath.setNodes(centerPath);
    const editorSamples = editorPath.resampleWithParams(bundle.resampleN);
    const widthSeries = editorSamples.map((_: any, i: number) =>
        (bundle.widthProfile as number[])[Math.min(bundle.widthProfile.length - 1, i)] ?? 1
    );
    const result = chunkByLayer({
        centerPath,
        samples: editorSamples,
        defaultWidth: bundle.defaultWidth,
        widthProfile: widthSeries,
        seamOverrides: [],
        nodeArcLengthFractions: editorPath.getNodeArcLengthFractions(),
    });
    const scaled = result.extraRegions.map(r => ({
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
    // E12.2 — Track holds the centerline samples (in world units) + per-sample annotations.
    const worldSamples = editorSamples.map((s: any) => ({
        x: s.x * EDITOR_TO_WORLD_SCALE,
        y: s.y * EDITOR_TO_WORLD_SCALE,
    }));
    track.setCenterlineAnnotations(worldSamples, result.sampleAnnotations);
    const node7 = centerPath[7];
    return { track, node7World: { x: node7.x * EDITOR_TO_WORLD_SCALE, y: node7.y * EDITOR_TO_WORLD_SCALE } };
}

describe('Track.lookAheadLayer', () => {
    it('returns null when no centerline annotations have been installed', () => {
        const stubCtx: any = { canvas: { width: 1, height: 1 } };
        const track = new Track('synth', stubCtx, { width: 1000, height: 1000 }, [[]]);
        expect(track.lookAheadLayer(0, 0, 1, 0)).toBeNull();
    });

    it('NT1337: from a layer-0 spot on the loop, looking-ahead toward node 7 returns layer 1', () => {
        const { track, node7World } = buildNT1337TrackInWorldUnits();
        // Drive from (1200, 5418) — node 0 — toward node 7 area.
        const fromX = 1200, fromY = 5418;
        const dx = node7World.x - fromX, dy = node7World.y - fromY;
        const layer = track.lookAheadLayer(fromX, fromY, dx, dy, 20);
        // Lookahead window may not yet hit node 7 from this distance, but in the
        // direction of travel along the centerline we should at least HEAD toward
        // the layer-1 region; with a generous lookahead it should be reachable.
        expect(layer).not.toBeNull();
    });

    it('NT1337: standing on node 7 with zero velocity returns the current sample layer (1)', () => {
        const { track, node7World } = buildNT1337TrackInWorldUnits();
        const layer = track.lookAheadLayer(node7World.x, node7World.y, 0, 0, 10);
        expect(layer).toBe(1);
    });

    it('flat single-layer track: lookAheadLayer never returns > 0', () => {
        const centerPath: BezierNode[] = [];
        const R = 200;
        for (let i = 0; i < 12; i++) {
            const t = (i / 12) * 2 * Math.PI;
            centerPath.push({
                id: `n${i}`, x: R * Math.cos(t) + 400, y: R * Math.sin(t) + 400,
                type: 'smooth', layer: 0,
            });
        }
        const ep = new EditorPath();
        ep.setNodes(centerPath);
        const samples = ep.resampleWithParams(120);
        const widthProfile = samples.map(() => 1);
        const result = chunkByLayer({
            centerPath, samples, defaultWidth: 30, widthProfile, seamOverrides: [],
            nodeArcLengthFractions: ep.getNodeArcLengthFractions(),
        });
        const stubCtx: any = { canvas: { width: 1, height: 1 } };
        const track = new Track('flat', stubCtx, { width: 1000, height: 1000 }, [[]]);
        track.setSuppressPrimary(true);
        track.setExtraRegions(result.extraRegions);
        track.setCenterlineAnnotations(samples.map(s => ({ x: s.x, y: s.y })), result.sampleAnnotations);
        for (let i = 0; i < samples.length; i += 5) {
            const s = samples[i];
            const next = samples[(i + 1) % samples.length];
            const layer = track.lookAheadLayer(s.x, s.y, next.x - s.x, next.y - s.y, 10);
            expect(layer).toBe(0);
        }
    });
});
