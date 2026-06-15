/**
 * P131 — sliced-model slice coordinates are quantized to MODEL_COORD_DECIMALS
 * on serialization (toBundle), shrinking the stored bytes ~2× while staying
 * visually lossless (finer than the 256px slicer source).
 */
import { describe, expect, it } from '@jest/globals';
import {
    EditorState,
    MODEL_COORD_DECIMALS,
    quantizeSlicedModelFeature,
    SlicedModelFeature,
} from '../EditorState';

const NOISY = -0.09238281250000001; // a real full-float coord from the slicer
const TRI = [[0.021484375, NOISY], [0.4334923847, -0.12345678], [-0.5, 0.5]];

function modelFeature(over: Partial<SlicedModelFeature> = {}): SlicedModelFeature {
    return {
        id: 'm1', kind: 'model', x: 1000, y: 500, scale: 300, yawDeg: 0, baseLayer: 0, layerGap: 1,
        slices: [
            { polygons: [{ outer: TRI.map(p => [...p]) }], fillCss: '#aa3322' },
            { polygons: [{ outer: TRI.map(p => [...p]), holes: [TRI.map(p => [p[0] * 0.3, p[1] * 0.3])] }], fillCss: '#3322aa' },
        ],
        sourceName: 'tree.glb',
        importParams: { sliceCount: 8 },
        ...over,
    };
}

const dpOf = (v: number): number => {
    const s = String(v);
    const i = s.indexOf('.');
    return i < 0 ? 0 : s.length - i - 1;
};

describe('quantizeSlicedModelFeature (P131)', () => {
    it('rounds every outer + hole coordinate to MODEL_COORD_DECIMALS', () => {
        const q = quantizeSlicedModelFeature(modelFeature());
        for (const s of q.slices) {
            for (const p of s.polygons) {
                for (const [x, y] of p.outer) {
                    expect(dpOf(x)).toBeLessThanOrEqual(MODEL_COORD_DECIMALS);
                    expect(dpOf(y)).toBeLessThanOrEqual(MODEL_COORD_DECIMALS);
                }
                for (const h of p.holes ?? []) {
                    for (const [x, y] of h) {
                        expect(dpOf(x)).toBeLessThanOrEqual(MODEL_COORD_DECIMALS);
                        expect(dpOf(y)).toBeLessThanOrEqual(MODEL_COORD_DECIMALS);
                    }
                }
            }
        }
        // Values stay within half-a-ULP-of-4dp of the originals (lossless feel).
        expect(q.slices[0].polygons[0].outer[0][0]).toBeCloseTo(0.0215, 4);
        expect(q.slices[0].polygons[0].outer[0][1]).toBeCloseTo(-0.0924, 4);
    });

    it('preserves structure, colors, holes, and metadata', () => {
        const q = quantizeSlicedModelFeature(modelFeature());
        expect(q.kind).toBe('model');
        expect(q.slices).toHaveLength(2);
        expect(q.slices[0].fillCss).toBe('#aa3322');
        expect(q.slices[1].polygons[0].holes).toHaveLength(1);
        expect(q.sourceName).toBe('tree.glb');
        expect(q.importParams).toEqual({ sliceCount: 8 });
    });

    it('is idempotent and does not mutate the input', () => {
        const f = modelFeature();
        const once = quantizeSlicedModelFeature(f);
        const twice = quantizeSlicedModelFeature(once);
        expect(twice).toEqual(once);
        // input untouched (still full precision)
        expect(f.slices[0].polygons[0].outer[0][0]).toBe(0.021484375);
    });

    it('shrinks the serialized byte size on realistic (long-float) slice data', () => {
        // A 64-vertex ring of full-precision floats, like real slicer
        // output (e.g. -0.09238281250000001), not hand-picked short ones.
        const ring: number[][] = [];
        for (let i = 0; i < 64; i++) {
            const a = (i / 64) * Math.PI * 2;
            ring.push([Math.cos(a) * 0.4187531, Math.sin(a) * 0.31624987]);
        }
        const f = modelFeature({ slices: [{ polygons: [{ outer: ring }], fillCss: '#abcdef' }] });
        const before = JSON.stringify(f).length;
        const after = JSON.stringify(quantizeSlicedModelFeature(f)).length;
        expect(after).toBeLessThan(before * 0.65); // ~halves on real data
    });
});

describe('EditorState.toBundle quantizes model features (P131)', () => {
    it('stores rounded coords in the bundle but leaves the in-memory feature full precision', () => {
        const s = new EditorState();
        s.addTerrainFeature(modelFeature());
        const bundle = s.toBundle();
        const stored = (bundle.terrainFeatures![0] as SlicedModelFeature);
        // bundle coords rounded
        expect(dpOf(stored.slices[0].polygons[0].outer[0][1])).toBeLessThanOrEqual(MODEL_COORD_DECIMALS);
        // in-memory state still carries the original noisy precision
        const live = s.terrainFeatures[0] as SlicedModelFeature;
        expect(live.slices[0].polygons[0].outer[0][1]).toBe(NOISY);
        // round-trip loads fine
        const s2 = new EditorState();
        s2.fromBundle(bundle);
        expect((s2.terrainFeatures[0] as SlicedModelFeature).slices).toHaveLength(2);
    });

    it('leaves mountain features unchanged on serialize', () => {
        const s = new EditorState();
        s.addTerrainFeature({
            id: 'mtn', kind: 'mountain', x: 12.3456789, y: 7.7, baseLayer: 0, peakLayer: 3, baseRadius: 99.9, seed: 1,
        });
        const stored = s.toBundle().terrainFeatures![0];
        expect(stored.kind).toBe('mountain');
        expect((stored as { x: number }).x).toBe(12.3456789); // untouched
    });
});
