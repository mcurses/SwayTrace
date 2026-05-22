import { describe, expect, it } from '@jest/globals';
import { EditorState, BezierNode } from '../EditorState';
import { EditorPath } from '../EditorPath';
import { chunkByLayer } from '../LayerChunker';

/**
 * Story 8.5: the editor's drawGhostPreview path uses the same chunker
 * the runtime does when any node has a non-zero layer. This test
 * exercises the exact same input-prep code path EditorManager uses
 * and verifies the chunker returns layered regions.
 */
describe('editor preview ↔ chunker integration', () => {
    function node(id: string, x: number, y: number, layer = 0): BezierNode {
        return { id, x, y, type: 'corner', layer };
    }

    it('produces chunked regions when the centerline has any layered node', () => {
        const state = new EditorState();
        state.centerPath = [
            node('n0', 0, 0, 0),
            node('n1', 100, 0, 0),
            node('n2', 200, 0, 1),
            node('n3', 300, 0, 1),
            node('n4', 400, 0, 0),
            node('n5', 500, 0, 0),
        ];
        state.defaultWidth = 60;
        state.resampleN = 64;
        state.widthProfile = Array(64).fill(1);

        const path = new EditorPath();
        path.setNodes(state.centerPath);
        const samples = path.resampleWithParams(state.resampleN);
        const widthSeries = samples.map((_, i) =>
            state.widthProfile[Math.min(state.widthProfile.length - 1, i)] ?? 1
        );
        const result = chunkByLayer({
            centerPath: state.centerPath,
            samples,
            defaultWidth: state.defaultWidth,
            widthProfile: widthSeries,
            seamOverrides: state.seamOverrides,
        });

        expect(result.chunked).toBe(true);
        expect(result.extraRegions.length).toBeGreaterThanOrEqual(2);
        // Every region carries stroke polylines (outer + inner) for the
        // editor's open-polyline render path (no visible cap edges).
        for (const r of result.extraRegions) {
            expect(r.strokes).toBeDefined();
            expect(r.strokes!.length).toBe(2);
        }
    });

    it('P017: chunks even an all-layer-0 centerline (no fallback to broken legacy bounds)', () => {
        const state = new EditorState();
        state.centerPath = [
            node('a', 0, 0, 0),
            node('b', 100, 0, 0),
            node('c', 200, 0, 0),
            node('d', 300, 0, 0),
        ];
        state.defaultWidth = 60;
        state.resampleN = 32;
        state.widthProfile = Array(32).fill(1);

        const path = new EditorPath();
        path.setNodes(state.centerPath);
        const samples = path.resampleWithParams(state.resampleN);
        const result = chunkByLayer({
            centerPath: state.centerPath,
            samples,
            defaultWidth: state.defaultWidth,
            widthProfile: state.widthProfile,
            seamOverrides: state.seamOverrides,
        });

        expect(result.chunked).toBe(true);
        expect(result.extraRegions.length).toBe(1);
        expect(result.extraRegions[0].layer).toBe(0);
        expect(result.extraRegions[0].strokes?.length).toBe(2);
    });
});
