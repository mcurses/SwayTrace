/**
 * E45.4 — sliced-model feature editing helpers, mirroring
 * EditorMountainOps' shape (typed-`any` back-ref to EditorManager,
 * one history commit per discrete edit).
 */
import type { SlicedModelFeature, TerrainFeature } from '../editor/EditorState';
import type { SelectedModelStats } from '../editor/editorChromeTypes';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type EM = any;

export type ModelEditField = 'scale' | 'yawDeg' | 'baseLayer' | 'layerGap';

export class EditorModelOps {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    constructor(private em: any) {}

    private get s(): EM {
        return this.em as unknown as EM;
    }

    private selectedModels(): SlicedModelFeature[] {
        if (!this.s.editorState) return [];
        return (this.s.editorState.terrainFeatures as TerrainFeature[])
            .filter((f): f is SlicedModelFeature => f.kind === 'model' && this.s.selectedTerrainFeatureIds.has(f.id));
    }

    applySelectedModelsEdit(field: ModelEditField, value: number): void {
        const selected = this.selectedModels();
        if (selected.length === 0) return;
        let changed = 0;
        for (const f of selected) {
            if (field === 'layerGap') {
                if ((f.layerGap ?? 1) === value) continue;
                f.layerGap = Math.max(1, Math.round(value));
            } else if (field === 'scale') {
                const clamped = Math.max(10, value);
                if (f.scale === clamped) continue;
                f.scale = clamped;
            } else {
                if (f[field] === value) continue;
                f[field] = value;
            }
            changed++;
        }
        if (changed === 0) return;
        this.s.editorState.markDirty();
        this.s.commitHistory(`edit-model-${field}`);
        this.s.rerenderRequested = true;
        this.updateModelEditUI();
    }

    /** Override one slice's extracted color (single selection only). */
    applySelectedModelSliceColor(sliceIndex: number, hex: string): void {
        const selected = this.selectedModels();
        if (selected.length !== 1) return;
        const f = selected[0];
        const slice = f.slices[sliceIndex];
        if (!slice || slice.fillCss === hex) return;
        slice.fillCss = hex;
        this.s.editorState.markDirty();
        this.s.commitHistory('edit-model-slice-color');
        this.s.rerenderRequested = true;
        this.updateModelEditUI();
    }

    /** Insert a freshly built feature at a world point and select it. */
    placeModelFeature(feature: SlicedModelFeature, at: { x: number; y: number }): void {
        if (!this.s.editorState) return;
        const placed = { ...feature, x: at.x, y: at.y };
        this.s.editorState.addTerrainFeature(placed);
        this.s.selectedTerrainFeatureIds = new Set([placed.id]);
        this.s.selectedTerrainFeatureId = placed.id;
        this.s.commitHistory('place-model');
        this.s.rerenderRequested = true;
        this.updateModelEditUI();
    }

    updateModelEditUI(): void {
        if (!this.s.editorUI || typeof this.s.editorUI.updateModelSelection !== 'function') return;
        const selected = this.selectedModels();
        if (selected.length === 0) {
            this.s.editorUI.updateModelSelection(null);
            return;
        }
        const agree = <K extends 'scale' | 'yawDeg' | 'baseLayer'>(key: K): number | null => {
            const v = selected[0][key];
            return selected.every(f => f[key] === v) ? v : null;
        };
        const agreeGap = (): number | null => {
            const v = selected[0].layerGap ?? 1;
            return selected.every(f => (f.layerGap ?? 1) === v) ? v : null;
        };
        const stats: SelectedModelStats = {
            count: selected.length,
            scale: agree('scale'),
            yawDeg: agree('yawDeg'),
            baseLayer: agree('baseLayer'),
            layerGap: agreeGap(),
            sourceName: selected.length === 1 ? (selected[0].sourceName ?? null) : null,
            // Per-slice swatches only make sense for a single feature.
            slices: selected.length === 1
                ? selected[0].slices.map(sl => ({ fillCss: sl.fillCss ?? '#808080' }))
                : null,
            importParams: selected.length === 1 ? (selected[0].importParams ?? null) : null,
        };
        this.s.editorUI.updateModelSelection(stats);
    }
}
