/**
 * E37.5 — mountain editing helpers — extracted from EditorManager.
 * Pure code move; behaviour unchanged.
 */
import type { TerrainFeature } from '../editor/EditorState';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type EM = any;

export class EditorMountainOps {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    constructor(private em: any) {}

    private get s(): EM {
        return this.em as unknown as EM;
    }

    mountainsFromPath(path: { x: number; y: number }[]): TerrainFeature[] {
        if (path.length === 0) return [];
        const s = this.s.mountainSettings;
        if (s.baseRadius <= 0 || s.spacing <= 0) return [];
        const peak = Math.max(s.baseLayer, s.peakLayer);
        const base = Math.min(s.baseLayer, s.peakLayer);
        // Walk arc length, emit one mountain per `spacing` world units.
        const points: { x: number; y: number }[] = [path[0]];
        let acc = 0;
        for (let i = 1; i < path.length; i++) {
            const dx = path[i].x - path[i - 1].x;
            const dy = path[i].y - path[i - 1].y;
            const seg = Math.hypot(dx, dy);
            if (seg === 0) continue;
            let remaining = seg;
            const ux = dx / seg, uy = dy / seg;
            let from = path[i - 1];
            while (acc + remaining >= s.spacing) {
                const need = s.spacing - acc;
                const px = from.x + ux * need;
                const py = from.y + uy * need;
                points.push({ x: px, y: py });
                from = { x: px, y: py };
                remaining -= need;
                acc = 0;
            }
            acc += remaining;
        }
        const now = Date.now();
        return points.map((p, i) => ({
            id: `mtn_${now}_${i}_${Math.random().toString(36).slice(2, 7)}`,
            kind: 'mountain',
            x: p.x,
            y: p.y,
            baseLayer: base,
            peakLayer: peak,
            baseRadius: s.baseRadius,
            seed: now + i,
            layerGap: s.layerGap,
            // P035 — stamp brush colors onto new mountains so the user
            // sees their picked gradient immediately.
            baseColor: s.baseColor,
            peakColor: s.peakColor,
            // P042 — stamp the brush steepness onto new mountains.
            steepness: s.steepness,
        }));
    }


    applySelectedMountainsColorEdit(
        field: 'baseColor' | 'peakColor',
        value: string,
    ): void {
        if (!this.s.editorState || this.s.selectedTerrainFeatureIds.size === 0) return;
        let changed = 0;
        for (const id of this.s.selectedTerrainFeatureIds) {
            const f = this.s.editorState.terrainFeatures.find(t => t.id === id);
            if (!f || f.kind !== 'mountain') continue; // E45.4
            if (f[field] === value) continue;
            f[field] = value;
            changed++;
        }
        if (changed === 0) return;
        this.s.editorState.markDirty();
        this.s.commitHistory(`edit-mountain-${field}`);
        this.s.rerenderRequested = true;
        this.updateMountainEditUI();
    }


    applySelectedMountainsEdit(
        field: 'baseLayer' | 'peakLayer' | 'baseRadius' | 'seed' | 'layerGap' | 'steepness',
        value: number,
    ): void {
        if (!this.s.editorState || this.s.selectedTerrainFeatureIds.size === 0) return;
        let changed = 0;
        for (const id of this.s.selectedTerrainFeatureIds) {
            const f = this.s.editorState.terrainFeatures.find(t => t.id === id);
            if (!f || f.kind !== 'mountain') continue; // E45.4 — models have their own ops
            if (field === 'layerGap') {
                if ((f.layerGap ?? 1) === value) continue;
                f.layerGap = value;
            } else if (field === 'steepness') {
                const clamped = Math.max(0, Math.min(1, value));
                if ((f.steepness ?? 0.75) === clamped) continue;
                f.steepness = clamped;
            } else {
                if (f[field] === value) continue;
                f[field] = value;
            }
            changed++;
        }
        if (changed === 0) return;
        this.s.editorState.markDirty();
        this.s.commitHistory(`edit-mountain-${field}`);
        this.s.rerenderRequested = true;
        this.updateMountainEditUI();
    }


    updateMountainEditUI(): void {
        if (!this.s.editorUI) return;
        if (!this.s.editorState || this.s.selectedTerrainFeatureIds.size === 0) {
            this.s.editorUI.updateMountainSelection(null);
            return;
        }
        // E45.4 — model features have their own panel; keep mountain stats mountain-only.
        const selected = this.s.editorState.terrainFeatures.filter(f => f.kind === 'mountain' && this.s.selectedTerrainFeatureIds.has(f.id));
        if (selected.length === 0) {
            this.s.editorUI.updateMountainSelection(null);
            return;
        }
        const agree = <K extends 'baseLayer' | 'peakLayer' | 'baseRadius' | 'seed'>(key: K): number | null => {
            const v = selected[0][key];
            return selected.every(f => f[key] === v) ? v : null;
        };
        const agreeGap = (): number | null => {
            const v = selected[0].layerGap ?? 1;
            return selected.every(f => (f.layerGap ?? 1) === v) ? v : null;
        };
        // P035 — aggregate per-mountain color; null = mixed across selection.
        const agreeColor = (key: 'baseColor' | 'peakColor'): string | null => {
            const v = selected[0][key];
            if (v === undefined) return null;
            return selected.every(f => f[key] === v) ? v : null;
        };
        // P042 — aggregate steepness; default 0.75 if unset on individual features.
        const agreeSteepness = (): number | null => {
            const v = selected[0].steepness ?? 0.75;
            return selected.every(f => (f.steepness ?? 0.75) === v) ? v : null;
        };
        this.s.editorUI.updateMountainSelection({
            count: selected.length,
            baseLayer: agree('baseLayer'),
            peakLayer: agree('peakLayer'),
            baseRadius: agree('baseRadius'),
            seed: agree('seed'),
            layerGap: agreeGap(),
            baseColor: agreeColor('baseColor'),
            peakColor: agreeColor('peakColor'),
            steepness: agreeSteepness(),
        });
    }

}
