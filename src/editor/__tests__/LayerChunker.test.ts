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

// Long-axis length of a seam polygon = midpoint(v0,v3) → midpoint(v1,v2)
// distance. Matches the buildSeamPolygon vertex order in LayerChunker.
function polyLongAxisLength(poly: number[][]): number {
    const ax = (poly[0][0] + poly[3][0]) / 2;
    const ay = (poly[0][1] + poly[3][1]) / 2;
    const bx = (poly[1][0] + poly[2][0]) / 2;
    const by = (poly[1][1] + poly[2][1]) / 2;
    return Math.hypot(bx - ax, by - ay);
}

// X-extent of a closed ribbon polygon.
function ribbonXExtent(poly: number[][]): { minX: number; maxX: number } {
    let minX = Infinity, maxX = -Infinity;
    for (const p of poly) {
        if (p[0] < minX) minX = p[0];
        if (p[0] > maxX) maxX = p[0];
    }
    return { minX, maxX };
}

describe('chunkByLayer', () => {
    // E39.2 — chunker overlap must be measured in WORLD DISTANCE
    // (>= seamDepthBaseline = halfWidth * 0.8), not a fixed sample
    // count. Otherwise dense-sampling tracks underfill the seam area
    // (BLUE bug — dark stripe at ramp foot in the L=0 lit canvas).
    describe('E39.2 — world-distance overlap', () => {
        // Tight sampling: 5 world units between samples along x=[0..500].
        // halfWidth = 50 → seamDepthBaseline = 40. Default overlap = 2
        // samples = 10 world units — too short to cover seamDepth.
        // Required overlap >= ceil(40 / 5) = 8 samples = 40 world units.
        const tightPath = [
            node('n0', 0,   0, 0),
            node('n1', 50,  0, 0),
            node('n2', 100, 0, 1),
            node('n3', 200, 0, 1),
            node('n4', 250, 0, 0),
            node('n5', 500, 0, 0),
        ];
        // 50 samples between x=0 and x=500 → spacing 10 units.
        const tightSamples: { x: number; y: number; t: number; sFrac: number }[] = [];
        for (let i = 0; i < 50; i++) {
            const x = i * 10;
            // Decide layer based on x position vs the centerPath
            const layer = (x >= 100 && x <= 200) ? 1 : 0;
            tightSamples.push({ x, y: 0, t: 0, sFrac: i / 50 });
            void layer;
        }
        const tightWidths = tightSamples.map(() => 1);

        it('chunk polygon extends past the seam by at least seamDepthBaseline in world distance', () => {
            const { extraRegions } = chunkByLayer({
                centerPath: tightPath, samples: tightSamples,
                defaultWidth: 100, widthProfile: tightWidths,
            });
            // With 50 samples × sFrac=i/50 and the centerPath above,
            // sampleToNodeIndex maps L=1 nodes to samples i=17..33,
            // which sit at x=[170..330] (sampleSpacing=10). Pre-fix
            // overlap=2 samples = 20 world units → ribbon
            // x ∈ [150, 350]. Post-fix (overlap = ceil(40/10) = 4
            // samples = 40 world units) → ribbon x ∈ [130, 370].
            const l1 = extraRegions.find(r => r.layer === 1);
            expect(l1).toBeDefined();
            const ribbon = l1!.boundaries[0];
            const { minX, maxX } = ribbonXExtent(ribbon);
            expect(minX).toBeLessThanOrEqual(140); // pre-fix: 150
            expect(maxX).toBeGreaterThanOrEqual(340); // pre-fix: 330
        });
    });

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

    it('E18.2: applies SeamOverride.rampLengthFraction to the seam polygon length', () => {
        // Without override → default fraction 0.5 reproduces today's
        // seamDepth = halfWidth * 0.4. The polygon long-axis length is
        // therefore 2 * seamDepth = halfWidth * 0.8.
        // With override fraction 1.0 → seamDepth = halfWidth * 0.8 →
        // polygon long-axis length = halfWidth * 1.6 (2× the default).
        const { autoTransitions } = chunkByLayer({
            centerPath, samples, defaultWidth: 100, widthProfile,
        });
        // First transition is at the 0→1 seam at node n2.
        const defaultPolyLong = polyLongAxisLength(autoTransitions[0].polygon);

        const { autoTransitions: longer } = chunkByLayer({
            centerPath, samples, defaultWidth: 100, widthProfile,
            seamOverrides: [{ nodeId: 'n2', rampLengthFraction: 1.0 }],
        });
        const longPolyLong = polyLongAxisLength(longer[0].polygon);
        expect(longPolyLong).toBeGreaterThan(defaultPolyLong * 1.5);

        const { autoTransitions: shorter } = chunkByLayer({
            centerPath, samples, defaultWidth: 100, widthProfile,
            seamOverrides: [{ nodeId: 'n2', rampLengthFraction: 0.1 }],
        });
        const shortPolyLong = polyLongAxisLength(shorter[0].polygon);
        expect(shortPolyLong).toBeLessThan(defaultPolyLong * 0.5);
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
