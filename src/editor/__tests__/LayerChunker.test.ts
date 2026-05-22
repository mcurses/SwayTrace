import { describe, expect, it } from '@jest/globals';
import { chunkByLayer } from '../LayerChunker';
import { BezierNode } from '../EditorState';

function node(id: string, x: number, y: number, layer = 0): BezierNode {
    return { id, x, y, type: 'corner', layer };
}

// Simple 6-node closed loop along x-axis, layers [0,0,1,1,0,0]
const centerPath = [
    node('n0', 0, 0, 0),
    node('n1', 100, 0, 0),
    node('n2', 200, 0, 1),
    node('n3', 300, 0, 1),
    node('n4', 400, 0, 0),
    node('n5', 500, 0, 0),
];

// Synthetic samples: one per node for simplicity
const samples = centerPath.map((n, i) => ({
    x: n.x, y: n.y, t: 0, sFrac: i / centerPath.length,
}));
const widthProfile = samples.map(() => 1);

describe('chunkByLayer', () => {
    it('P017: emits a single layer-0 region for an all-layer-0 closed centerline', () => {
        const flat = centerPath.map(n => ({ ...n, layer: 0 }));
        const { extraRegions, chunked, autoTransitions } = chunkByLayer({
            centerPath: flat, samples, defaultWidth: 100, widthProfile,
        });
        // Always chunk (P017) — even flat tracks, so self-crossing closed
        // loops don't fall back to the broken legacy single-loop bounds.
        expect(chunked).toBe(true);
        expect(extraRegions.length).toBe(1);
        expect(extraRegions[0].layer).toBe(0);
        expect(extraRegions[0].strokes?.length).toBe(2);
        // No layer changes → no transitions.
        expect(autoTransitions).toEqual([]);
    });

    it('emits all-layer chunks and chunked=true when any node is non-zero layer', () => {
        const { extraRegions, chunked } = chunkByLayer({
            centerPath, samples, defaultWidth: 100, widthProfile,
        });
        expect(chunked).toBe(true);
        // Expect 2 chunks: one layer-1 run (samples 2-3), one layer-0 run
        // that includes samples 4,5,0,1 after wrap-merge.
        const layers = extraRegions.map(r => r.layer).sort();
        expect(layers).toEqual([0, 1]);
        expect(extraRegions.find(r => r.layer === 0)!.boundaries[0].length).toBeGreaterThan(0);
        expect(extraRegions.find(r => r.layer === 1)!.boundaries[0].length).toBeGreaterThan(0);
    });

    it('auto-derives transitions at every layer-change seam', () => {
        const { autoTransitions } = chunkByLayer({
            centerPath, samples, defaultWidth: 100, widthProfile,
        });
        // Two seams in the linear walk: 0->1 (samples 1->2) and 1->0 (samples 3->4)
        expect(autoTransitions).toHaveLength(2);
        expect(autoTransitions[0].fromLayer).toBe(0);
        expect(autoTransitions[0].toLayer).toBe(1);
        expect(autoTransitions[1].fromLayer).toBe(1);
        expect(autoTransitions[1].toLayer).toBe(0);
    });

    it('produces multiple regions per layer when two non-contiguous layer-1 runs exist', () => {
        const twoRuns = [
            node('a', 0, 0, 0),
            node('b', 100, 0, 1),
            node('c', 200, 0, 0),
            node('d', 300, 0, 1),
            node('e', 400, 0, 0),
        ];
        // Realistic sampling density: 4 samples per node so each run has
        // enough points to form a ribbon (single-sample runs are skipped).
        const samplesPerNode = 4;
        const total = twoRuns.length * samplesPerNode;
        const s = Array.from({ length: total }, (_, i) => ({
            x: (i / total) * 400, y: 0, t: 0, sFrac: i / total,
        }));
        const { extraRegions, autoTransitions } = chunkByLayer({
            centerPath: twoRuns, samples: s, defaultWidth: 100, widthProfile: s.map(() => 1),
        });
        // Final chunks after wrap-merge of first+last layer-0 runs:
        //   - 2 layer-1 runs (around nodes b and d)
        //   - 2 layer-0 runs (middle 'c' stretch, plus wrap-merged 'e'+'a')
        const layer1Count = extraRegions.filter(r => r.layer === 1).length;
        const layer0Count = extraRegions.filter(r => r.layer === 0).length;
        expect(layer1Count).toBe(2);
        expect(layer0Count).toBe(2);
        expect(autoTransitions).toHaveLength(4); // two seams each direction
    });

    it('wrap-merges first+last runs of the same layer (closed-loop seam)', () => {
        // Layers along the closed loop: [0,0,1,1,0,0] — first run (0..1)
        // and last run (4..5) share layer 0, should merge into one chunk
        // containing samples 4,5,0,1 in path order.
        const { extraRegions } = chunkByLayer({
            centerPath, samples, defaultWidth: 100, widthProfile,
        });
        const layer0 = extraRegions.find(r => r.layer === 0);
        expect(layer0).toBeDefined();
        // Single contiguous layer-0 chunk → exactly one layer-0 region.
        expect(extraRegions.filter(r => r.layer === 0)).toHaveLength(1);
    });
});
