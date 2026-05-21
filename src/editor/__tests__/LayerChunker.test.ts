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
    it('produces no extra regions when all nodes are layer 0', () => {
        const flat = centerPath.map(n => ({ ...n, layer: 0 }));
        const { extraRegions, autoTransitions } = chunkByLayer({
            centerPath: flat, samples, defaultWidth: 100, widthProfile,
        });
        expect(extraRegions).toEqual([]);
        expect(autoTransitions).toEqual([]);
    });

    it('produces one region per contiguous non-zero-layer run', () => {
        const { extraRegions } = chunkByLayer({
            centerPath, samples, defaultWidth: 100, widthProfile,
        });
        expect(extraRegions).toHaveLength(1);
        expect(extraRegions[0].layer).toBe(1);
        expect(extraRegions[0].boundaries[0].length).toBeGreaterThan(0);
    });

    it('auto-derives transitions at every layer-change seam', () => {
        const { autoTransitions } = chunkByLayer({
            centerPath, samples, defaultWidth: 100, widthProfile,
        });
        // Two seams: 0->1 (samples 1->2) and 1->0 (samples 3->4)
        expect(autoTransitions).toHaveLength(2);
        expect(autoTransitions[0].fromLayer).toBe(0);
        expect(autoTransitions[0].toLayer).toBe(1);
        expect(autoTransitions[1].fromLayer).toBe(1);
        expect(autoTransitions[1].toLayer).toBe(0);
    });

    it('produces two regions when two non-contiguous layer-1 runs exist', () => {
        const twoRuns = [
            node('a', 0, 0, 0),
            node('b', 100, 0, 1),
            node('c', 200, 0, 0),
            node('d', 300, 0, 1),
            node('e', 400, 0, 0),
        ];
        const s = twoRuns.map((n, i) => ({ x: n.x, y: n.y, t: 0, sFrac: i / twoRuns.length }));
        const { extraRegions, autoTransitions } = chunkByLayer({
            centerPath: twoRuns, samples: s, defaultWidth: 100, widthProfile: s.map(() => 1),
        });
        expect(extraRegions).toHaveLength(2);
        expect(autoTransitions).toHaveLength(4); // two seams each direction
    });
});
