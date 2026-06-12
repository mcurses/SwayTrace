/**
 * Mountain terrain features carved out of Track in E34.5. Owns the
 * `terrainFeatures` source array, the per-layer ring expansion cache,
 * and the per-layer metaball blob cache. Computed at set time, queried
 * per-frame.
 *
 * Zero coupling to lighting, layer geometry, or rendering — pure
 * in→cache→query.
 */
import { TerrainFeature } from '../../editor/EditorState';
import {
    expandMountainRings,
    MountainRing,
} from '../../editor/mountainTerrain';
import { featureLayers } from '../../editor/terrainFeatureUtil';
import { computeMountainBlobs, MountainBlob } from '../../editor/mountainMetaball';

export class TrackTerrainFeatures {
    private features: TerrainFeature[] = [];
    /**
     * Rings precomputed at set time, grouped by layer for cheap
     * per-frame lookup during compositeTrack.
     */
    private ringsByLayer: Map<number, MountainRing[]> = new Map();
    /**
     * Per-layer metaball blob cache (P037). Baked once per
     * setFeatures because tracks load infrequently; cost is amortised
     * across many render frames vs. ring-per-frame draws.
     */
    private blobsByLayer: Map<number, MountainBlob[]> = new Map();

    setFeatures(features: TerrainFeature[]): void {
        this.features = features.map((t) => ({ ...t }));
        this.ringsByLayer.clear();
        for (const f of this.features) {
            const rings = expandMountainRings(f);
            for (const r of rings) {
                let arr = this.ringsByLayer.get(r.layer);
                if (!arr) {
                    arr = [];
                    this.ringsByLayer.set(r.layer, arr);
                }
                arr.push(r);
            }
        }
        this.blobsByLayer = computeMountainBlobs(this.features);
    }

    /** Precomputed mountain rings whose layer matches; empty if none. */
    getRingsForLayer(layer: number): MountainRing[] {
        return this.ringsByLayer.get(layer) ?? [];
    }

    /** P037 — Precomputed metaball blobs at this layer; empty if none. */
    getBlobsForLayer(layer: number): MountainBlob[] {
        return this.blobsByLayer.get(layer) ?? [];
    }

    /**
     * P039 — Full per-layer blob map (read-only contract; the renderer
     * uses this to iterate every above-receiver layer for the shadow
     * caster pass without having to know the layer range upfront).
     */
    getAllBlobs(): ReadonlyMap<number, MountainBlob[]> {
        return this.blobsByLayer;
    }

    /**
     * E19.3 — read-only access for the shadow pass. Each entry's
     * baseRadius / position drives one shadow ellipse (not one per
     * ring — that would double-darken on overlap).
     */
    getFeatures(): TerrainFeature[] {
        return this.features;
    }

    /**
     * Layer set touched by all mountain features. Used by Track's
     * `getRenderLayers` to ensure mountain-only layers still get a
     * composite pass even though they have no road chunk.
     */
    getUsedLayers(): number[] {
        const set = new Set<number>();
        for (const t of this.features) {
            for (const L of featureLayers(t)) set.add(L);
        }
        return [...set];
    }
}
