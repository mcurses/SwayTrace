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

// Even-odd ray cast for point-in-polygon (closed ring).
function pointInPolygon(x: number, y: number, ring: number[][]): boolean {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const xi = ring[i][0], yi = ring[i][1];
        const xj = ring[j][0], yj = ring[j][1];
        const denom = (yj - yi) || 1e-12;
        if (((yi > y) !== (yj > y)) && (x < (xj - xi) * (y - yi) / denom + xi)) {
            inside = !inside;
        }
    }
    return inside;
}

describe('chunkByLayer', () => {
    // E41.4 — shared-vertex invariant on a CURVED centerline. E40
    // shipped the invariant against a straight x-axis fixture which
    // doesn't exercise the curvature error: straight-line
    // extrapolation `samplePoint + tangent × seamDepth` puts the
    // ramp's seam-edge XY OFF the centerline arc, and the chunk's
    // ribbon offset normal at that XY differs from the ramp's normal
    // by ~`seamDepth × κ` radians. This test is the curved counterpart.
    describe('E41.4 — shared-vertex invariant on a CURVED centerline', () => {
        // S-shape centerline: two opposite-curvature arcs joined at
        // the inflection. Layer transition placed mid-curve (= ON a
        // sample with non-zero local curvature), not at the inflection
        // (which has κ=0 locally), to maximise the error against the
        // straight-line extrapolation.
        const R = 200;   // arc radius
        const N = 60;    // samples per half-S
        const arcSpan = Math.PI * 0.6; // 108° of each arc
        const sShape: { x: number; y: number; t: number; sFrac: number }[] = [];
        // First arc: centre at (0, R), arcs from theta = -π/2 + small to
        // -π/2 + arcSpan. Goes from (0, 0) curving toward (+x, +y).
        for (let i = 0; i < N; i++) {
            const theta = -Math.PI / 2 + (i / N) * arcSpan;
            sShape.push({
                x: R * Math.cos(theta),
                y: R + R * Math.sin(theta),
                t: 0,
                sFrac: 0,
            });
        }
        // Inflection at the end of arc 1, start of arc 2.
        // Second arc: centre at (sShape[N-1].x*2, R), opposite curvature.
        const inflX = sShape[sShape.length - 1].x;
        const inflY = sShape[sShape.length - 1].y;
        const cx2 = 2 * inflX;
        const cy2 = inflY - R;
        // Start theta for arc 2 such that it begins at the inflection point.
        const startTheta2 = Math.atan2(inflY - cy2, inflX - cx2);
        for (let i = 1; i < N; i++) {
            const theta = startTheta2 - (i / N) * arcSpan;
            sShape.push({
                x: cx2 + R * Math.cos(theta),
                y: cy2 + R * Math.sin(theta),
                t: 0,
                sFrac: 0,
            });
        }
        // Fill in sFrac uniformly across the array length.
        sShape.forEach((s, i) => { s.sFrac = i / sShape.length; });
        const sWidths = sShape.map(() => 1);
        // Layer transitions at i=20 (mid-arc-1) and i=80 (mid-arc-2),
        // both well inside a curved region. centerPath nodes mirror
        // the sample layering: samples i=0..19 → L=0, i=20..79 → L=1,
        // i=80..end → L=0. Use the sample positions as centerPath nodes
        // for sampleToNodeIndex.
        const sCenterPath: BezierNode[] = sShape.map((s, i) => {
            let layer = 0;
            if (i >= 20 && i < 80) layer = 1;
            return { id: `c${i}`, x: s.x, y: s.y, type: 'corner', layer };
        });
        // Update sFrac so each sample maps to its own centerPath node
        sShape.forEach((s, i) => { s.sFrac = i / sCenterPath.length; });

        it('no chunk polygon vertex lies strictly inside any ramp polygon (curved)', () => {
            const { extraRegions, autoTransitions } = chunkByLayer({
                centerPath: sCenterPath, samples: sShape,
                defaultWidth: 100, widthProfile: sWidths,
            });
            const tol = 0.5;
            const nearAnyCorner = (v: number[], ring: number[][]): boolean => {
                for (const c of ring) {
                    if (Math.hypot(v[0] - c[0], v[1] - c[1]) < tol) return true;
                }
                return false;
            };
            const violations: { layer: number; vertex: number[]; rampIdx: number; depth: number }[] = [];
            for (let ri = 0; ri < autoTransitions.length; ri++) {
                const ramp = autoTransitions[ri].polygon;
                for (const chunk of extraRegions) {
                    for (const ring of chunk.boundaries) {
                        for (const v of ring) {
                            if (pointInPolygon(v[0], v[1], ramp) && !nearAnyCorner(v, ramp)) {
                                // Distance from vertex to nearest ramp corner =
                                // a rough measure of how far inside the ramp it is.
                                let minDist = Infinity;
                                for (const c of ramp) {
                                    const d = Math.hypot(v[0] - c[0], v[1] - c[1]);
                                    if (d < minDist) minDist = d;
                                }
                                violations.push({ layer: chunk.layer, vertex: v, rampIdx: ri, depth: +minDist.toFixed(2) });
                            }
                        }
                    }
                }
            }
            if (violations.length > 0) {
                const sample = violations.slice(0, 3).map(v =>
                    `L=${v.layer} vert (${v.vertex[0].toFixed(1)},${v.vertex[1].toFixed(1)}) inside ramp ${v.rampIdx} (depth=${v.depth})`,
                ).join('; ');
                throw new Error(`${violations.length} chunk vertex/vertices strictly inside ramp polygon on CURVED fixture. e.g. ${sample}`);
            }
            expect(violations).toEqual([]);
        });
    });

    // E40.5 — shared-vertex invariant. The chunker's emitted chunk
    // polygons must NOT extend past the seam into any ramp polygon's
    // footprint. After E40 the chunk ends exactly at `seam_point ±
    // rampLength/2`, sharing seam-edge vertices with the ramp polygon.
    // The test asserts the structural condition: no chunk polygon
    // vertex lies STRICTLY inside any ramp polygon. (Vertices on the
    // ramp boundary are fine — that's literally the shared edge.)
    describe('E40.5 — shared-vertex invariant', () => {
        // Build a 50-sample dense fixture along x-axis with one
        // L=0 → L=1 → L=0 transition. seamDepth varies with rampLength.
        const denseCenter = [
            node('n0', 0,   0, 0),
            node('n1', 50,  0, 0),
            node('n2', 100, 0, 1),
            node('n3', 200, 0, 1),
            node('n4', 250, 0, 0),
            node('n5', 500, 0, 0),
        ];
        const dense: { x: number; y: number; t: number; sFrac: number }[] = [];
        for (let i = 0; i < 50; i++) {
            dense.push({ x: i * 10, y: 0, t: 0, sFrac: i / 50 });
        }
        const denseW = dense.map(() => 1);

        it('no chunk polygon vertex lies strictly inside any ramp polygon', () => {
            const { extraRegions, autoTransitions } = chunkByLayer({
                centerPath: denseCenter, samples: dense,
                defaultWidth: 100, widthProfile: denseW,
            });
            // A chunk vertex coincident with a ramp corner (shared
            // vertex — the GOAL of E40) is OK. A chunk vertex more
            // than `tol` inside the ramp is a violation.
            const tol = 0.5;
            const nearAnyCorner = (v: number[], ring: number[][]): boolean => {
                for (const c of ring) {
                    if (Math.hypot(v[0] - c[0], v[1] - c[1]) < tol) return true;
                }
                return false;
            };
            const violations: { layer: number; vertex: number[]; rampIdx: number }[] = [];
            for (let ri = 0; ri < autoTransitions.length; ri++) {
                const ramp = autoTransitions[ri].polygon;
                for (const chunk of extraRegions) {
                    for (const ring of chunk.boundaries) {
                        for (const v of ring) {
                            if (pointInPolygon(v[0], v[1], ramp) && !nearAnyCorner(v, ramp)) {
                                violations.push({ layer: chunk.layer, vertex: v, rampIdx: ri });
                            }
                        }
                    }
                }
            }
            if (violations.length > 0) {
                const sample = violations.slice(0, 3).map(v =>
                    `L=${v.layer} vert (${v.vertex[0].toFixed(1)},${v.vertex[1].toFixed(1)}) inside ramp ${v.rampIdx}`,
                ).join('; ');
                throw new Error(`${violations.length} chunk vertex/vertices strictly inside ramp polygon. e.g. ${sample}`);
            }
            expect(violations).toEqual([]);
        });

        it('chunk seam-end midpoint matches the adjacent ramp edge midpoint (within 0.5 unit)', () => {
            const { extraRegions, autoTransitions } = chunkByLayer({
                centerPath: denseCenter, samples: dense,
                defaultWidth: 100, widthProfile: denseW,
            });
            // For each ramp, both adjacent layer chunks' ribbon
            // boundary must have an X extreme near the ramp's seam
            // edge X. ramp 0 (0→1 at samples[17], samplePoint x=170,
            // seamDepth=20 → low edge x=150, high edge x=190).
            // L=0 chunk's high-X extreme should be ≈ 150 (low side
            // of ramp); L=1 chunk's low-X extreme should be ≈ 190.
            // For ramp 1 (1→0 at samples[34], samplePoint x=340,
            // seamDepth=20 → low edge x=320, high edge x=360).
            // L=1 chunk's high-X extreme ≈ 320; L=0 chunk's low-X
            // (across the wrap-merged ribbon) reachable ≈ 360.
            const l0 = extraRegions.find(r => r.layer === 0);
            const l1 = extraRegions.find(r => r.layer === 1);
            expect(l0).toBeDefined();
            expect(l1).toBeDefined();
            const l1ext = ribbonXExtent(l1!.boundaries[0]);
            // L=1 ribbon spans seam-edge to seam-edge along x.
            expect(Math.abs(l1ext.minX - 190)).toBeLessThan(0.5);
            expect(Math.abs(l1ext.maxX - 320)).toBeLessThan(0.5);
        });
    });

    // E39.2 → SUPERSEDED BY E40. The old E39.2 invariant ("chunk
    // extends past seam by world-distance overlap") is now replaced
    // by E40's stronger invariant ("chunk ends EXACTLY at the seam
    // edge, sharing vertices with the ramp polygon"). The L=1 chunk's
    // ribbon X-extent on the dense fixture is [190, 320], matching
    // the seam edges exactly — NOT extending past them.
    describe('E39.2 → E40 superseded — chunk ends at seam edge', () => {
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

        it('L=1 ribbon ends exactly at the seam edges (no overshoot, no undershoot)', () => {
            const { extraRegions } = chunkByLayer({
                centerPath: tightPath, samples: tightSamples,
                defaultWidth: 100, widthProfile: tightWidths,
            });
            // With 50 samples × sFrac=i/50 the sampleToNodeIndex map
            // puts L=1 nodes at samples 17..33. The seams sit at
            // samplePoint x=170 (incoming, edge x=190) and x=340
            // (outgoing, edge x=320). After E40 the L=1 ribbon's X
            // extent is exactly [190, 320] — matching ramp edges, not
            // overshooting like E39 (would have been [130, 370]) nor
            // undershooting like pre-E39 (would have been [150, 350]).
            const l1 = extraRegions.find(r => r.layer === 1);
            expect(l1).toBeDefined();
            const { minX, maxX } = ribbonXExtent(l1!.boundaries[0]);
            expect(Math.abs(minX - 190)).toBeLessThan(0.5);
            expect(Math.abs(maxX - 320)).toBeLessThan(0.5);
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
