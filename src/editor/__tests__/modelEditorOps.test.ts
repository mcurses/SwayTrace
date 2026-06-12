/**
 * E45.4 — editor-side model feature ops: feature construction from a
 * slice result, selection edits, per-slice recolor, placement, and
 * kind-isolation of the mountain stats panel.
 */
import { describe, expect, it, jest } from '@jest/globals';
import { EditorState, SlicedModelFeature } from '../EditorState';
import { buildSlicedModelFeature } from '../slicer/featureBuild';
import { SliceResult } from '../slicer/sliceTypes';
import { EditorModelOps } from '../../mode/EditorModelOps';
import { EditorMountainOps } from '../../mode/EditorMountainOps';

const TRI = [[-0.4, -0.4], [0.4, -0.4], [0, 0.4]];

function sliceResult(): SliceResult {
    return {
        slices: [
            { polygons: [], fillCss: null },                       // leading empty — trimmed
            { polygons: [{ outer: TRI, holes: [] }], fillCss: '#aa3322' },
            { polygons: [{ outer: TRI, holes: [] }], fillCss: '#33aa22' },
            { polygons: [], fillCss: null },                       // trailing empty — trimmed
        ],
        stats: { triangleCount: 99, totalVertices: 6 },
    };
}

describe('buildSlicedModelFeature', () => {
    it('builds a model feature, trimming empty edge slices', () => {
        const f = buildSlicedModelFeature(sliceResult(), {
            scale: 250, baseLayer: 1, layerGap: 2, sourceName: 'tree.glb',
            importParams: { sliceCount: 4 },
        });
        expect(f.kind).toBe('model');
        expect(f.id.startsWith('model_')).toBe(true);
        expect(f.slices).toHaveLength(2);
        expect(f.slices[0].fillCss).toBe('#aa3322');
        expect(f.scale).toBe(250);
        expect(f.baseLayer).toBe(1);
        expect(f.layerGap).toBe(2);
        expect(f.sourceName).toBe('tree.glb');
        expect(f.importParams).toEqual({ sliceCount: 4 });
        expect(f.x).toBe(0);
        expect(f.yawDeg).toBe(0);
    });

    it('does not alias polygons with the slice result', () => {
        const result = sliceResult();
        const f = buildSlicedModelFeature(result, { scale: 100 });
        f.slices[0].polygons[0].outer[0][0] = 123;
        expect(result.slices[1].polygons[0].outer[0][0]).toBe(-0.4);
    });
});

// ---- fake EditorManager backref --------------------------------------

function makeFakeEM() {
    const editorState = new EditorState();
    const em = {
        editorState,
        selectedTerrainFeatureIds: new Set<string>(),
        selectedTerrainFeatureId: null as string | null,
        rerenderRequested: false,
        commits: [] as string[],
        commitHistory(kind: string) { this.commits.push(kind); },
        editorUI: {
            updateMountainSelection: jest.fn(),
            updateModelSelection: jest.fn(),
        },
        updateMountainEditUI() { /* not under test */ },
    };
    return em;
}

function placedModel(em: ReturnType<typeof makeFakeEM>, over: Partial<SlicedModelFeature> = {}): SlicedModelFeature {
    const f: SlicedModelFeature = {
        id: over.id ?? `model_${Math.random().toString(36).slice(2)}`,
        kind: 'model', x: 100, y: 100, scale: 200, yawDeg: 0, baseLayer: 0,
        slices: [{ polygons: [{ outer: TRI }], fillCss: '#aa3322' }],
        ...over,
    };
    em.editorState.addTerrainFeature(f);
    return em.editorState.terrainFeatures.find(t => t.id === f.id) as SlicedModelFeature;
}

describe('EditorModelOps', () => {
    it('applies numeric edits to selected model features and commits once', () => {
        const em = makeFakeEM();
        const ops = new EditorModelOps(em);
        const a = placedModel(em);
        const b = placedModel(em);
        em.editorState.addTerrainFeature({
            id: 'mtn_x', kind: 'mountain', x: 0, y: 0, baseLayer: 0, peakLayer: 3, baseRadius: 50, seed: 1,
        });
        em.selectedTerrainFeatureIds = new Set([a.id, b.id, 'mtn_x']);

        ops.applySelectedModelsEdit('scale', 400);
        expect(a.scale).toBe(400);
        expect(b.scale).toBe(400);
        const mtn = em.editorState.terrainFeatures.find(t => t.id === 'mtn_x');
        expect(mtn && mtn.kind === 'mountain' && (mtn as { baseRadius: number }).baseRadius).toBe(50);
        expect(em.commits).toEqual(['edit-model-scale']);
    });

    it('skips the commit when nothing changes', () => {
        const em = makeFakeEM();
        const ops = new EditorModelOps(em);
        const a = placedModel(em);
        em.selectedTerrainFeatureIds = new Set([a.id]);
        ops.applySelectedModelsEdit('scale', 200); // already 200
        expect(em.commits).toEqual([]);
    });

    it('recolors a single slice and commits', () => {
        const em = makeFakeEM();
        const ops = new EditorModelOps(em);
        const a = placedModel(em);
        em.selectedTerrainFeatureIds = new Set([a.id]);
        ops.applySelectedModelSliceColor(0, '#0000ff');
        expect(a.slices[0].fillCss).toBe('#0000ff');
        expect(em.commits).toEqual(['edit-model-slice-color']);
    });

    it('pushes selection stats: agreement, mixed → null, slices only for single', () => {
        const em = makeFakeEM();
        const ops = new EditorModelOps(em);
        const a = placedModel(em, { scale: 200, yawDeg: 10 });
        const b = placedModel(em, { scale: 300, yawDeg: 10 });
        em.selectedTerrainFeatureIds = new Set([a.id, b.id]);
        ops.updateModelEditUI();
        const stats = em.editorUI.updateModelSelection.mock.calls[em.editorUI.updateModelSelection.mock.calls.length - 1][0] as {
            count: number; scale: number | null; yawDeg: number | null; slices: unknown;
        };
        expect(stats.count).toBe(2);
        expect(stats.scale).toBeNull();
        expect(stats.yawDeg).toBe(10);
        expect(stats.slices).toBeNull();

        em.selectedTerrainFeatureIds = new Set([a.id]);
        ops.updateModelEditUI();
        const single = em.editorUI.updateModelSelection.mock.calls[em.editorUI.updateModelSelection.mock.calls.length - 1][0] as {
            count: number; slices: { fillCss: string }[];
        };
        expect(single.count).toBe(1);
        expect(single.slices).toHaveLength(1);
        expect(single.slices[0].fillCss).toBe('#aa3322');
    });

    it('pushes null when no model feature is selected', () => {
        const em = makeFakeEM();
        const ops = new EditorModelOps(em);
        em.selectedTerrainFeatureIds = new Set(['mtn_only']);
        ops.updateModelEditUI();
        expect(em.editorUI.updateModelSelection).toHaveBeenLastCalledWith(null);
    });

    it('places a feature at the given world point, selects it, commits', () => {
        const em = makeFakeEM();
        const ops = new EditorModelOps(em);
        const f = buildSlicedModelFeature(sliceResult(), { scale: 250 });
        ops.placeModelFeature(f, { x: 1234, y: 567 });
        const placed = em.editorState.terrainFeatures[0] as SlicedModelFeature;
        expect(placed.kind).toBe('model');
        expect(placed.x).toBe(1234);
        expect(placed.y).toBe(567);
        expect(em.selectedTerrainFeatureIds.has(placed.id)).toBe(true);
        expect(em.selectedTerrainFeatureId).toBe(placed.id);
        expect(em.commits).toEqual(['place-model']);
    });
});

describe('EditorMountainOps kind isolation (E45.4)', () => {
    it('mountain stats ignore selected model features', () => {
        const em = makeFakeEM();
        const mops = new EditorMountainOps(em);
        placedModel(em, { id: 'model_sel' });
        em.editorState.addTerrainFeature({
            id: 'mtn_sel', kind: 'mountain', x: 0, y: 0, baseLayer: 0, peakLayer: 3, baseRadius: 70, seed: 1,
        });
        em.selectedTerrainFeatureIds = new Set(['model_sel', 'mtn_sel']);
        mops.updateMountainEditUI();
        const stats = em.editorUI.updateMountainSelection.mock.calls[em.editorUI.updateMountainSelection.mock.calls.length - 1][0] as {
            count: number; baseRadius: number | null;
        };
        expect(stats.count).toBe(1);
        expect(stats.baseRadius).toBe(70);
    });

    it('mountain numeric edits skip model features', () => {
        const em = makeFakeEM();
        const mops = new EditorMountainOps(em);
        const model = placedModel(em, { id: 'model_sel2', baseLayer: 0 });
        em.editorState.addTerrainFeature({
            id: 'mtn_sel2', kind: 'mountain', x: 0, y: 0, baseLayer: 0, peakLayer: 3, baseRadius: 70, seed: 1,
        });
        em.selectedTerrainFeatureIds = new Set(['model_sel2', 'mtn_sel2']);
        mops.applySelectedMountainsEdit('baseRadius', 90);
        expect((model as unknown as { baseRadius?: number }).baseRadius).toBeUndefined();
        const mtn = em.editorState.terrainFeatures.find(t => t.id === 'mtn_sel2') as { baseRadius: number };
        expect(mtn.baseRadius).toBe(90);
    });
});
