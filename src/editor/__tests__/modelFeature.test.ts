/**
 * E45.3 — SlicedModelFeature: blob bake (transform, layers, holes),
 * terrain-feature helpers used by the shadow passes, used-layer
 * accounting, and bundle round-trip.
 */
import { describe, expect, it } from '@jest/globals';
import { EditorState, SlicedModelFeature, TerrainFeature } from '../EditorState';
import { expandSlicedModelBlobs } from '../modelFeature';
import { computeMountainBlobs } from '../mountainMetaball';
import { featureFootprintRadius, featureTopLayer } from '../terrainFeatureUtil';
import { TrackTerrainFeatures } from '../../components/Playfield/TrackTerrainFeatures';

/** Unit square (local units), centered. */
const SQUARE = [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]];

function modelFeature(over: Partial<SlicedModelFeature> = {}): SlicedModelFeature {
    return {
        id: 'model_test_1',
        kind: 'model',
        x: 1000,
        y: 500,
        scale: 300,
        yawDeg: 0,
        baseLayer: 2,
        layerGap: 3,
        slices: [
            { polygons: [{ outer: SQUARE }], fillCss: '#ff0000' },
            { polygons: [{ outer: SQUARE.map(p => [p[0] * 0.5, p[1] * 0.5]) }], fillCss: '#00ff00' },
        ],
        ...over,
    };
}

function mountain(): TerrainFeature {
    return {
        id: 'mtn_1', kind: 'mountain', x: 0, y: 0,
        baseLayer: 0, peakLayer: 2, baseRadius: 100, seed: 7,
    };
}

describe('expandSlicedModelBlobs', () => {
    it('maps slices to baseLayer + i*layerGap with world-transformed polygons', () => {
        const blobs = expandSlicedModelBlobs(modelFeature());
        expect(blobs.map(b => b.layer)).toEqual([2, 5]);
        // scale 300, yaw 0: local (-0.5,-0.5) → world (1000-150, 500-150)
        expect(blobs[0].polygon).toContainEqual([850, 350]);
        expect(blobs[0].aabb).toEqual([850, 350, 1150, 650]);
        expect(blobs[0].fillCss).toBe('#ff0000');
        expect(blobs[1].fillCss).toBe('#00ff00');
        expect(blobs[0].dominantFeatureId).toBe('model_test_1');
        expect(blobs[0].simplePolygon.length).toBeGreaterThanOrEqual(3);
    });

    it('applies yaw rotation around the feature center', () => {
        const blobs = expandSlicedModelBlobs(modelFeature({ yawDeg: 90, slices: [{ polygons: [{ outer: [[0.5, 0], [0.6, 0.1], [0.4, 0.1]] }], fillCss: '#fff' }] }));
        // 90° CW in a y-down world: (0.5, 0) → (0, 0.5) → world (1000, 650)
        const [px, py] = blobs[0].polygon[0];
        expect(px).toBeCloseTo(1000);
        expect(py).toBeCloseTo(650);
    });

    it('carries holes through the transform', () => {
        const f = modelFeature({
            slices: [{
                polygons: [{ outer: SQUARE, holes: [SQUARE.map(p => [p[0] * 0.2, p[1] * 0.2])] }],
                fillCss: '#123456',
            }],
        });
        const blobs = expandSlicedModelBlobs(f);
        expect(blobs[0].holes).toHaveLength(1);
        expect(blobs[0].holes![0]).toContainEqual([970, 470]);
    });

    it('skips empty slices without shifting later layers', () => {
        const f = modelFeature({
            slices: [
                { polygons: [{ outer: SQUARE }], fillCss: '#ff0000' },
                { polygons: [], fillCss: null },
                { polygons: [{ outer: SQUARE }], fillCss: '#0000ff' },
            ],
        });
        const blobs = expandSlicedModelBlobs(f);
        expect(blobs.map(b => b.layer)).toEqual([2, 8]);
    });
});

describe('computeMountainBlobs with mixed feature kinds', () => {
    it('emits model blobs alongside mountain metaballs', () => {
        const map = computeMountainBlobs([mountain(), modelFeature()]);
        // Mountain rings on 0..2, model slices on 2 and 5.
        expect(map.get(5)).toHaveLength(1);
        expect(map.get(2)!.length).toBeGreaterThanOrEqual(2); // mountain ring blob + model slice
        expect(map.get(0)!.length).toBeGreaterThanOrEqual(1);
    });
});

describe('terrainFeatureUtil', () => {
    it('reports top layer and footprint radius for both kinds', () => {
        expect(featureTopLayer(mountain())).toBe(2);
        expect(featureTopLayer(modelFeature())).toBe(5); // base 2 + 1*gap3
        expect(featureFootprintRadius(mountain())).toBe(100);
        expect(featureFootprintRadius(modelFeature())).toBe(150); // scale/2
    });

    it('handles inverted mountains (peak below base)', () => {
        const inv: TerrainFeature = { ...mountain(), baseLayer: 5, peakLayer: -3 } as TerrainFeature;
        expect(featureTopLayer(inv)).toBe(5);
    });
});

describe('TrackTerrainFeatures with model features', () => {
    it('includes model slice layers in getUsedLayers and blob lookup', () => {
        const t = new TrackTerrainFeatures();
        t.setFeatures([modelFeature()]);
        expect(t.getUsedLayers().sort((a, b) => a - b)).toEqual([2, 5]);
        expect(t.getBlobsForLayer(5)).toHaveLength(1);
        expect(t.getBlobsForLayer(3)).toHaveLength(0);
    });
});

describe('bundle round-trip', () => {
    it('serializes a model feature losslessly and without aliasing', () => {
        const s = new EditorState();
        s.addTerrainFeature(modelFeature({ sourceName: 'tree.glb' }));
        const bundle = s.toBundle();

        // Mutating the editor state after toBundle must not leak into the bundle.
        const f = s.terrainFeatures[0] as SlicedModelFeature;
        f.slices[0].polygons[0].outer[0][0] = 999;
        expect((bundle.terrainFeatures![0] as SlicedModelFeature).slices[0].polygons[0].outer[0][0]).toBe(-0.5);

        const s2 = new EditorState();
        s2.fromBundle(bundle);
        const restored = s2.terrainFeatures[0] as SlicedModelFeature;
        expect(restored.kind).toBe('model');
        expect(restored.sourceName).toBe('tree.glb');
        expect(restored.slices).toHaveLength(2);
        expect(restored.slices[1].fillCss).toBe('#00ff00');
        // And the restored copy is independent of the bundle.
        restored.slices[0].polygons[0].outer[0][0] = -42;
        expect((bundle.terrainFeatures![0] as SlicedModelFeature).slices[0].polygons[0].outer[0][0]).toBe(-0.5);
    });
});

describe('pointInModelFeature (P129 click-to-select)', () => {
    const { pointInModelFeature } = require('../modelFeature');
    const square = (over = {}) => ({
        id: 'm', kind: 'model', x: 1000, y: 500, scale: 200, yawDeg: 0, baseLayer: 0,
        slices: [{ polygons: [{ outer: SQUARE }], fillCss: '#fff' }],
        ...over,
    });

    it('hits anywhere inside the full footprint, not just the center', () => {
        const f = square();
        expect(pointInModelFeature(f, 1000, 500)).toBe(true);   // center
        expect(pointInModelFeature(f, 1090, 590)).toBe(true);   // near corner (footprint ±100)
        expect(pointInModelFeature(f, 1099, 401)).toBe(true);   // near edge
    });

    it('misses outside the footprint', () => {
        const f = square();
        expect(pointInModelFeature(f, 1200, 500)).toBe(false);
        expect(pointInModelFeature(f, 1000, 650)).toBe(false);
    });

    it('respects yaw rotation', () => {
        const f = square({ yawDeg: 45 });
        // Rotated 45°: the axis-aligned corner (1090,590) of the unrotated
        // square now sticks out past the rotated silhouette near the old
        // corner, but a point on the rotated diagonal is inside.
        expect(pointInModelFeature(f, 1000, 500)).toBe(true);   // center always in
        expect(pointInModelFeature(f, 1130, 500)).toBe(true);   // +x apex of the rotated square (half-diag ≈ 141)
        expect(pointInModelFeature(f, 1095, 595)).toBe(false);  // old axis corner now outside
    });

    it('misses inside a hole', () => {
        const f = square({
            slices: [{ polygons: [{ outer: SQUARE, holes: [SQUARE.map(p => [p[0] * 0.3, p[1] * 0.3])] }], fillCss: '#fff' }],
        });
        expect(pointInModelFeature(f, 1000, 500)).toBe(false);  // dead center is in the hole
        expect(pointInModelFeature(f, 1080, 500)).toBe(true);   // on the ring body
    });
});
