import { describe, expect, it } from '@jest/globals';
import * as fs from 'fs';
import * as path from 'path';
import { chunkByLayer } from '../LayerChunker';
import { EditorPath } from '../EditorPath';
import { BezierNode } from '../EditorState';

/**
 * E12.1 — Chunker emits per-sample `bridgeOver` annotation: true iff the
 * sample's XY is geometrically inside at least one chunk whose layer
 * differs from the sample's own layer.
 *
 * Runtime uses this (via Track.lookAheadLayer in 12.2/12.3) to decide
 * whether the player is approaching the under-bridge area or the ramp,
 * so the bridge alpha fade kicks in only for true bridge-over geometry.
 */

const NEW_TRACK_1337 = JSON.parse(fs.readFileSync(
    path.join(__dirname, '../../components/Playfield/__tests__/fixtures-newTrack1337.json'), 'utf8'));

function buildNT1337Result() {
    const centerPath = NEW_TRACK_1337.centerPath as BezierNode[];
    const editorPath = new EditorPath();
    editorPath.setNodes(centerPath);
    const samples = editorPath.resampleWithParams(NEW_TRACK_1337.resampleN);
    const widthSeries = samples.map((_, i) =>
        (NEW_TRACK_1337.widthProfile as number[])[Math.min(NEW_TRACK_1337.widthProfile.length - 1, i)] ?? 1
    );
    return chunkByLayer({
        centerPath,
        samples,
        defaultWidth: NEW_TRACK_1337.defaultWidth,
        widthProfile: widthSeries,
        seamOverrides: [],
        nodeArcLengthFractions: editorPath.getNodeArcLengthFractions(),
    });
}

describe('chunkByLayer — sampleAnnotations', () => {
    it('emits annotations parallel to input samples', () => {
        const result = buildNT1337Result();
        expect(Array.isArray(result.sampleAnnotations)).toBe(true);
        expect(result.sampleAnnotations.length).toBe(NEW_TRACK_1337.resampleN);
    });

    it('every annotation has { layer, bridgeOver }', () => {
        const result = buildNT1337Result();
        for (const a of result.sampleAnnotations) {
            expect(typeof a.layer).toBe('number');
            expect(typeof a.bridgeOver).toBe('boolean');
        }
    });

    it('NT1337: at least some layer-1 samples are bridgeOver (the bridge crosses the loop)', () => {
        const result = buildNT1337Result();
        const layer1Annotations = result.sampleAnnotations.filter(a => a.layer === 1);
        expect(layer1Annotations.length).toBeGreaterThan(0);
        const anyBridgeOver = layer1Annotations.some(a => a.bridgeOver);
        expect(anyBridgeOver).toBe(true);
    });

    it('flat single-layer track: no sample is bridgeOver', () => {
        // Build a synthetic flat closed loop, all layer-0.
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
        expect(result.sampleAnnotations.every(a => !a.bridgeOver)).toBe(true);
    });

    it('keeps existing ChunkResult fields intact', () => {
        const result = buildNT1337Result();
        expect(result.chunked).toBe(true);
        expect(Array.isArray(result.extraRegions)).toBe(true);
        expect(Array.isArray(result.autoTransitions)).toBe(true);
    });
});
