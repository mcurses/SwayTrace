import { Dimensions } from "../../utils/Utils";
import { SampleAnnotation } from "../../editor/LayerChunker";
import { Checkpoint, computeCheckpoints } from "../../race/CheckpointGenerator";
import { TerrainFeature } from "../../editor/EditorState";
import { MountainRing } from "../../editor/mountainTerrain";
import { MountainBlob } from "../../editor/mountainMetaball";
import { StreetLamp } from "../../decor/streetLamps";
import { TrackStreetLamps } from "./TrackStreetLamps";
import { PointLightGL, OccluderPolygon, PointLight } from "../../render/PointLightGL";
import { HEIGHT_PER_LAYER as HEIGHT_PER_LAYER_FOR_LIGHTING } from "../../render/geometry";
import { computeSignedArea, getWallHit, WallHit } from "./trackGeometryQueries";
import { TrackTerrainFeatures } from "./TrackTerrainFeatures";
import { TrackLightingBake } from "./TrackLightingBake";
import { TrackLayerGeometry, LayerCollision } from "./TrackLayerGeometry";
import { TrackRenderState } from "./TrackRenderState";
const LIGHTING_BAKE_AUTO_THRESHOLD_MS = 200;
const LIGHTING_BAKE_TIME_KEY_PREFIX = 'lighting_bake_ms__';
const LIGHTING_BAKE_RES_FACTOR = 0.5; // bake at half-res of map size

// E34.2 — LayerCollision moved to TrackLayerGeometry.ts; imported above.
// E34.5 — WallHit moved to trackGeometryQueries.ts alongside getWallHit.
// E34.7 — buildCarvePolygon + drawLayer + draw moved to TrackRenderState.

class Track {
    name: string;
    boundaries: number[][][];
    mapSize: Dimensions
    checkpoints: Checkpoint[] = [];

    // Ring metadata for collision normals (primary / layer 0)
    private ringAreas: number[] = [];
    private outerIndex: number = 0;
    private inwardSign: number[] = [];

    // E07.2: additional layers' collision data, keyed by layer index.
    // E34.2 — chunked-track layer geometry extracted to a dedicated
    // module. Track exposes facade methods so callers don't need to
    // learn the new module. See TrackLayerGeometry for the owned
    // fields (extraLayers, render arrays, suppressPrimary flag) and
    // spatial queries (geoLayerAt, isUnderRealBridgeCrossing, etc.).
    private layerGeo = new TrackLayerGeometry();
    // E15 — procedural terrain (mountains). Painted PER FRAME by
    // WorldRenderer.compositeTrack inside the per-layer parallax
    // transform — NOT baked into per-layer canvases (which would
    // allocate huge map-sized canvases for every layer a feature
    // touches; with 20 mountains spanning 16 layers that was Gigabytes).
    // E34.5 — terrain feature state lives in its own module.
    // Track exposes setTerrainFeatures + getters as facade methods.
    private terrain = new TrackTerrainFeatures();
    // E34.4 — render-side state (centerline samples + annotations + width
    // metadata, ramp polygons, smooth path cache, road-grain renderer)
    // extracted to TrackRenderState. Track exposes facade methods.
    private renderState = new TrackRenderState();
    // E24.1 / E34.3 — auto-placed street lamps along the centerline.
    // Owned by TrackStreetLamps; Track exposes a facade getter and
    // calls `rebuild` whenever the centerline / annotations refresh.
    private lampsModule = new TrackStreetLamps();
    // E34.6 — lighting bake state extracted to TrackLightingBake.
    private lighting = new TrackLightingBake();
    private lightingTrackName: string = '';
    // E27 — actual world rect the lit canvas covers. Computed from
    // lamp + centerline extent so we don't trust the bundle's
    // potentially-too-small mapSize.
    private lightingWorldRect: { x: number; y: number; w: number; h: number } | null = null;

    constructor(name: string, _trackCtx: CanvasRenderingContext2D, mapSize: Dimensions, boundaries: number[][][]) {
        this.name = name;
        this.mapSize = mapSize;
        this.boundaries = boundaries;
    }

    setBounds(boundaries: number[][][], ctx: CanvasRenderingContext2D) {
        this.boundaries = boundaries;
        this.primaryBoundsAABBDirty = true; // P127

        // Compute ring metadata for collision normals
        this.ringAreas = boundaries.map(ring => this.computeSignedArea(ring));
        this.outerIndex = this.ringAreas.reduce((maxIdx, area, idx, areas) => 
            Math.abs(area) > Math.abs(areas[maxIdx]) ? idx : maxIdx, 0);
        this.inwardSign = this.ringAreas.map(area => area >= 0 ? 1 : -1); // CCW => +1
        
        // Rebuild cached smooth path for rendering
        this.renderState.rebuildSmoothPath(this.boundaries);

        this.computeCheckpoints();
        this.draw(ctx);
    }

    computeCheckpoints(stride: number = 10): void {
        this.checkpoints = computeCheckpoints(this.boundaries, { stride });
        // E25.2 — re-place lamps now that checkpoints (the actual
        // road-edge intersections) are available.
        this.rebuildStreetLamps();
    }

    /**
     * Replace the auto-derived checkpoints with an explicit list. Used by
     * chunked / layered tracks where the legacy DTW-based generator can't
     * pair "outer" and "inner" rings (each chunk is its own ribbon).
     */
    setCheckpoints(checkpoints: Checkpoint[]): void {
        this.checkpoints = checkpoints;
        // E25.2 — re-place lamps now that checkpoints are known.
        this.rebuildStreetLamps();
    }

    drawCheckpoints(ctx: CanvasRenderingContext2D, opts?: { showIds?: boolean; activated?: Set<number> }): void {
        for (const checkpoint of this.checkpoints) {
            ctx.save();
            
            if (checkpoint.isStart) {
                ctx.strokeStyle = 'rgba(0, 255, 0, 0.85)'; // Bright green for start/finish
                ctx.lineWidth = 3;
            } else if (opts?.activated?.has(checkpoint.id)) {
                ctx.strokeStyle = 'rgba(0, 255, 0, 0.5)'; // Pale green for activated
                ctx.lineWidth = 1;
            } else {
                ctx.strokeStyle = 'rgba(255, 255, 255, 0.6)'; // White for inactive
                ctx.lineWidth = 1;
            }
            
            ctx.beginPath();
            ctx.moveTo(checkpoint.a.x, checkpoint.a.y);
            ctx.lineTo(checkpoint.b.x, checkpoint.b.y);
            ctx.stroke();
            
            if (opts?.showIds) {
                ctx.fillStyle = 'rgba(255, 255, 255, 0.8)';
                ctx.font = '12px Arial';
                const midX = (checkpoint.a.x + checkpoint.b.x) / 2;
                const midY = (checkpoint.a.y + checkpoint.b.y) / 2;
                ctx.fillText(checkpoint.id.toString(), midX, midY);
            }
            
            ctx.restore();
        }
    }

    /**
     * E07.2 / fig-8 fix: install per-layer collision regions. May include
     * layer 0 — when it does, `setSuppressPrimary(true)` should be called
     * so the legacy single-loop primary bounds is skipped for collision
     * and render. Each region's boundaries are already in world coords.
     *
     * Multiple regions on the same layer are MERGED — collision walks all
     * rings; render draws all rings.
     */
    setExtraRegions(regions: { layer: number; boundaries: number[][][]; strokes?: number[][][]; bridgeOver?: boolean }[]): void {
        this.layerGeo.setRegions(regions);
    }

    /**
     * When the chunker emits layer-0 regions (e.g., a figure-8), the legacy
     * primary bounds must be skipped — they're broken because the
     * single-loop bounds generator can't handle self-crossing centerlines.
     */
    setSuppressPrimary(suppress: boolean): void {
        this.layerGeo.setSuppressPrimary(suppress);
    }

    /** True iff chunked extra regions carry the entire surface (legacy primary bounds skipped). */
    public isPrimarySuppressed(): boolean {
        return this.layerGeo.isPrimarySuppressed();
    }

    /**
     * P127 — padded world AABB of all road/terrain chunk geometry at
     * `layer`, for whole-layer viewport culling. Includes the legacy
     * primary boundaries for layer 0 when they aren't suppressed.
     * Null = no chunk content at this layer.
     */
    public getLayerChunkAABB(layer: number): readonly [number, number, number, number] | null {
        const chunked = this.layerGeo.getLayerChunkAABB(layer);
        if (layer !== 0 || this.layerGeo.isPrimarySuppressed()) return chunked;
        const primary = this.getPrimaryBoundsAABB();
        if (!primary) return chunked;
        if (!chunked) return primary;
        return [
            Math.min(chunked[0], primary[0]),
            Math.min(chunked[1], primary[1]),
            Math.max(chunked[2], primary[2]),
            Math.max(chunked[3], primary[3]),
        ];
    }

    // P127 — lazily-computed AABB of the legacy primary boundaries,
    // padded like the chunked cache. Invalidated by setBounds.
    private primaryBoundsAABB: [number, number, number, number] | null = null;
    private primaryBoundsAABBDirty = true;

    private getPrimaryBoundsAABB(): readonly [number, number, number, number] | null {
        if (this.primaryBoundsAABBDirty) {
            this.primaryBoundsAABBDirty = false;
            this.primaryBoundsAABB = null;
            const PAD = 128;
            let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
            for (const ring of this.boundaries) {
                for (const p of ring) {
                    if (p[0] < minX) minX = p[0];
                    if (p[0] > maxX) maxX = p[0];
                    if (p[1] < minY) minY = p[1];
                    if (p[1] > maxY) maxY = p[1];
                }
            }
            if (Number.isFinite(minX)) {
                this.primaryBoundsAABB = [minX - PAD, minY - PAD, maxX + PAD, maxY + PAD];
            }
        }
        return this.primaryBoundsAABB;
    }

    /** Per-region closed ring boundaries (for fill / minimap). Empty when not chunked. */
    public getExtraBoundariesForRender(): number[][][][] {
        return this.layerGeo.getBoundariesForRender();
    }

    /** Per-region open stroke polylines (parallel to boundaries). May contain undefined for legacy regions. */
    public getExtraStrokesForRender(): (number[][][] | undefined)[] {
        return this.layerGeo.getStrokesForRender();
    }

    /**
     * Per-chunk layer index (parallel to extraBoundariesForRender).
     * Required by ShadowRenderer to decide which chunks are casters at
     * receiver layer L. Before E34.2 this was a public field on Track;
     * the field moved to TrackLayerGeometry but callers using
     * `(track as any).extraLayerForRender` silently received undefined,
     * which made daytime bridge shadows disappear (every chunk got
     * treated as layer 0 → no chunk above any receiver → empty shadow
     * polygons path). See E38.3 NOTES.
     */
    public getExtraLayerForRender(): number[] {
        return this.layerGeo.getLayerForRender();
    }

    /** Per-chunk bridgeOver flag (parallel to extraBoundariesForRender). Same E34.2 regression risk as getExtraLayerForRender. */
    public getExtraBridgeOverForRender(): boolean[] {
        return this.layerGeo.getBridgeOverForRender();
    }

    /**
     * P018 — Which chunked layer geometrically contains (x, y)? When
     * multiple chunks contain it (overlap zones between layers), the
     * HIGHEST layer wins so bridges take priority over the surface
     * below. Returns null if no chunked layer contains the point.
     *
     * Used by the runtime to snap `car.layer` to actual geometry instead
     * of relying on small transition polygons — the chunks' polygons
     * spatially overlap (P011 overlap) so the polygon-only path missed
     * the layer swap when the car entered another chunk via the overlap.
     */
    public geoLayerAt(x: number, y: number): number | null {
        // First: chunk lookup (highest containing layer wins).
        const chunkLayer = this.layerGeo.geoLayerAt(x, y);
        if (chunkLayer !== null) return chunkLayer;
        // E40 fallback: chunks no longer overlap into the ramp area, so
        // a point in a ramp polygon's footprint isn't in any chunk.
        // Return max(fromLayer, toLayer) — the higher layer "owns" the
        // ramp's airspace for snap purposes (consistent with the old
        // P018 "highest containing layer wins" semantic).
        for (const ramp of this.renderState.rampPolygons) {
            if (ramp.polygon.length < 3) continue;
            let inside = false;
            const ring = ramp.polygon;
            for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
                const xi = ring[i][0], yi = ring[i][1];
                const xj = ring[j][0], yj = ring[j][1];
                const denom = (yj - yi) || 1e-12;
                if (((yi > y) !== (yj > y)) && (x < (xj - xi) * (y - yi) / denom + xi)) inside = !inside;
            }
            if (inside) return Math.max(ramp.fromLayer, ramp.toLayer);
        }
        return null;
    }

    /**
     * P019 — Returns the layer the car should snap to, or null if its
     * current layer is still valid.
     *
     * Policy:
     *  - If `currentLayer`'s chunk contains the car → null (no snap;
     *    the car is legitimately on its current layer, even if a
     *    higher layer's bridge polygon also covers this XY — e.g.
     *    driving on the road UNDER a bridge).
     *  - Otherwise → highest-containing layer (or null if none).
     *
     * Layer-up transitions (driving onto the bridge) are owned by
     * LayerTransitionController polygons (P012), not geometric
     * containment. This snap only catches the case where the car
     * ended up in some chunk that isn't its current layer's — e.g.
     * via the P011 overlap zone — and needs to be re-anchored.
     */
    /**
     * E12.2 — Install centerline samples + annotations from the chunker
     * (world units). Both arrays must be the same length; pass empty
     * arrays to clear.
     */
    public setCenterlineAnnotations(samples: { x: number; y: number }[], annotations: SampleAnnotation[]): void {
        this.renderState.setCenterline(samples, annotations);
        // E24.1 — recompute lamp placements whenever the centerline +
        // annotations are refreshed. Cheap: O(samples) arc walk.
        this.rebuildStreetLamps();
    }

    /**
     * E17 — install per-sample width metadata so drawLayer can render
     * road grain (perpendicular ticks) at the correct width. Called
     * alongside setCenterlineAnnotations from Game.applyExtraRegions.
     */
    public setCenterlineWidths(halfWidthWorld: number, widthSeries: number[]): void {
        this.renderState.setCenterlineWidths(halfWidthWorld, widthSeries);
    }

    /**
     * E21.1 — Read-only centerline data shaped for the collectible
     * spawn helper. Returns the same arrays held privately; callers
     * must not mutate them.
     */
    public getCenterlineForSpawn(): { samples: { x: number; y: number }[]; widthSeries: number[]; halfWidth: number } {
        return this.renderState.getCenterlineForSpawn();
    }

    /**
     * P080 — Track's mapSize was set once at construction (initial
     * DEFAULT_MAP_SIZE) and never updated after a track loaded with
     * different dimensions. Code that read `track.mapSize` for things
     * baked-once-at-track-load (the lighting bake's worldRect) ended
     * up clipping lamps placed past the original bounds. Game now
     * calls this whenever it calls applyMapSize.
     */
    public setMapSize(size: Dimensions): void {
        if (this.mapSize.width === size.width && this.mapSize.height === size.height) return;
        this.mapSize = { ...size };
        // The cached lighting bake was sized to the OLD mapSize; drop
        // it so the next bake allocates one matching the new bounds.
        this.lighting.dispose();
    }

    /** E24.1 — auto-placed street lamps from the current centerline. */
    public getStreetLamps(): readonly StreetLamp[] {
        return this.lampsModule.getLamps();
    }

    /** P084 — ramp polygons (for the night-light clip in compositeTrack). */
    public getRampPolygons(): ReadonlyArray<{ polygon: number[][]; fromLayer: number; toLayer: number; renderExtension: number }> {
        return this.renderState.rampPolygons;
    }

    // E34.6 — lighting accessors delegate to the bake module.
    public getLightingCanvas(layer: number): HTMLCanvasElement | null {
        return this.lighting.getCanvasForLayer(layer);
    }
    public getLightingCanvasForFlat(layer: number): HTMLCanvasElement | null {
        return this.lighting.getCanvasForFlatLayer(layer);
    }
    public getRampLitCanvas(): HTMLCanvasElement | null {
        return this.lighting.getRampLitCanvas();
    }
    public getLastLightingBakeMs(): number | null {
        return this.lighting.getLastBakeMs();
    }
    /** E62.5 — what the last lighting bake cost per pass and whether it failed (for load diagnostics). */
    public getLightingBakeReport(): { totalMs: number | null; failure: string | null; passes: readonly { pass: string; ms: number; width: number; height: number }[] } {
        return {
            totalMs: this.lighting.getLastBakeMs(),
            failure: this.lighting.getLastBakeFailure(),
            passes: this.lighting.getLastBakeBreakdown(),
        };
    }
    public getLightingWorldRect(): { x: number; y: number; w: number; h: number } | null {
        return this.lighting.getWorldRect();
    }
    public setLightingTrackName(name: string): void {
        this.lightingTrackName = name;
    }

    /**
     * E24.4 — bake the point-light night lighting for every road layer.
     *
     * Auto-bake is gated: if a prior bake took > 200 ms (per
     * `lighting_bake_ms__<trackName>` in localStorage), we skip the
     * auto-bake on track load and require an explicit user trigger
     * via the editor button. `force = true` bypasses the gate.
     *
     * Returns the wall-clock time taken in ms. A negative value
     * indicates the bake was skipped (gated, no lamps, no GL).
     */
    public bakeLighting(force: boolean = false): number {
        return this.lighting.bake({
            streetLamps: this.lampsModule.getLamps(),
            mapSize: this.mapSize,
            roadLayers: this.getRoadLayers(),
            centerlineSamples: this.renderState.centerlineSamples,
            boundaries: this.boundaries,
            suppressPrimary: this.layerGeo.isPrimarySuppressed(),
            extraBoundariesForRender: this.layerGeo.getBoundariesForRender(),
            extraLayerForRender: this.layerGeo.getLayerForRender(),
            extraBridgeOverForRender: this.layerGeo.getBridgeOverForRender(),
            rampPolygons: this.renderState.rampPolygons,
            trackName: this.lightingTrackName,
            force,
        });
    }

    private rebuildStreetLamps(): void {
        const samples = this.renderState.centerlineSamples;
        // widthSeries / annotations may lag the samples install briefly;
        // fall back to constant-1 / layer-0 if they haven't arrived yet.
        const ws = this.renderState.centerlineWidthSeries.length === samples.length
            ? this.renderState.centerlineWidthSeries
            : samples.map(() => 1);
        const ann = this.renderState.centerlineAnnotations.length === samples.length
            ? this.renderState.centerlineAnnotations
            : samples.map(() => ({ layer: 0, bridgeOver: false } as SampleAnnotation));
        this.lampsModule.rebuild({
            samples,
            widthSeries: ws,
            halfWidth: this.renderState.centerlineHalfWidth || 60,
            annotations: ann.map(a => ({ layer: a.layer })),
            // E25.2 — checkpoints carry the actual road-edge
            // intersections (cp.a + cp.b), so the placer can put
            // lamps right on the kerb instead of guessing from
            // halfWidth.
            checkpoints: this.checkpoints,
        });
    }

    /**
     * E12.2 — Walk the centerline ahead of (x, y) in the (vx, vy) direction
     * and return the MAX layer seen across the next `lookahead` samples.
     * Returns null when no centerline has been installed.
     *
     * Direction-of-travel disambiguation: at self-crossings (the bridge
     * area) two centerline samples can sit nearly equidistant on
     * different segments. We pick the sample whose tangent best matches
     * (vx, vy); when velocity is zero we just take the nearest sample.
     */
    /**
     * E13.6 — At world (x, y), classify the geometric relationship between
     * the nearest `lowerLayer` centerline sample and the nearest
     * `higherLayer` centerline sample by their tangent directions:
     *   - tangents nearly PARALLEL (|cos θ| > 0.7, i.e. angle < 45°):
     *     ramp / transition — centerlines flow into each other; don't fade
     *   - tangents nearly PERPENDICULAR (|cos θ| ≤ 0.7): real bridge
     *     crossing — centerlines cross at this XY; fade
     *
     * Pure geometry, no velocity dependence — fixes the flicker that
     * the velocity-based lookahead caused under stationary cars.
     * Returns null when either layer has no samples.
     */
    /**
     * E14.3 — Per-chunk "is (x, y) inside a bridge-over chunk on
     * `higherLayer`?" predicate. Walks the chunker's per-chunk
     * `bridgeOver` flag (computed at track-load: true iff the chunk's
     * polygon contains at least one centerline sample of a DIFFERENT
     * layer). Stable per-XY; binary; cheap.
     *
     * NOTE: a single L>0 chunk often spans both the bridge crossing
     * and the ramps that lead to/from it, so this flag is true
     * everywhere within the chunk's polygon — including the ramp foot.
     * The caller (WorldRenderer fade gate) must compose this with the
     * E14.6 ramp-suppression factor (distance to nearest transition
     * polygon involving `higherLayer`) to avoid fading at the ramp.
     */
    public isUnderRealBridgeCrossing(x: number, y: number, _lowerLayer: number, higherLayer: number): boolean {
        return this.layerGeo.isUnderRealBridgeCrossing(x, y, higherLayer);
    }

    /**
     * P034 — Signed Euclidean distance from (x, y) to the nearest chunk
     * polygon at `higherLayer` that is annotated as a bridge
     * (extraBridgeOverForRender). Negative inside any such polygon
     * (depth past the nearest edge); positive outside (distance to
     * nearest edge); +Infinity when no such polygon exists.
     *
     * Used by WorldRenderer's "glow" fade so the bridge alpha can
     * start dropping BEFORE the car enters the polygon — driving
     * toward an underpass eases the bridge open instead of waiting
     * for the polygon crossing to trigger the fade.
     */
    public signedDistanceToBridgeAt(x: number, y: number, higherLayer: number): number {
        return this.layerGeo.signedDistanceToBridgeAt(x, y, higherLayer);
    }

    /**
     * E11.1 — Distinct render layers in ascending order. Includes layer 0
     * for legacy primary bounds when not suppressed, plus every layer
     * present in the chunked extra regions. Used by per-layer compositing
     * so higher layers can be drawn with dynamic alpha.
     */
    /**
     * Layers that need their own offscreen surface canvas (road geometry
     * only). Terrain features are painted directly in the composite pass
     * — they do NOT need a canvas, so listing them here would just waste
     * memory.
     */
    public getRoadLayers(): number[] {
        const set = new Set<number>();
        if (!this.layerGeo.isPrimarySuppressed()) set.add(0);
        for (const l of this.layerGeo.getExtraRenderLayers()) set.add(l);
        return [...set].sort((a, b) => a - b);
    }

    public getUsedRenderLayers(): number[] {
        const set = new Set<number>();
        if (!this.layerGeo.isPrimarySuppressed()) set.add(0);
        for (const l of this.layerGeo.getExtraRenderLayers()) set.add(l);
        // E15 — terrain features can introduce layers that aren't backed
        // by any road chunk (e.g. a mountain at layer 3 on a flat track).
        // These are iterated by the composite pass so their rings get
        // painted, but DO NOT get their own canvas (see getRoadLayers).
        for (const L of this.terrain.getUsedLayers()) set.add(L);
        return [...set].sort((a, b) => a - b);
    }

    // E34.5 — terrain methods now delegate to the TrackTerrainFeatures
    // module. Track keeps the facade so external callers (Game,
    // WorldRenderer) don't need to know the split.
    public setTerrainFeatures(features: TerrainFeature[]): void {
        this.terrain.setFeatures(features);
    }
    public getTerrainRingsForLayer(layer: number): MountainRing[] {
        return this.terrain.getRingsForLayer(layer);
    }
    public getMountainBlobsForLayer(layer: number): MountainBlob[] {
        return this.terrain.getBlobsForLayer(layer);
    }
    public getAllMountainBlobs(): ReadonlyMap<number, MountainBlob[]> {
        return this.terrain.getAllBlobs();
    }
    public getTerrainFeatures(): TerrainFeature[] {
        return this.terrain.getFeatures();
    }

    /**
     * E18.4 — install ramp metadata (world units). drawLayer uses each
     * entry to compute a per-canvas destination-out carve that hides
     * both the flat ramp underprint and the chunker's 2-sample ribbon
     * overlap on the appropriate side. The renderer paints a tilted
     * trapezoid over the carved area at composite time.
     *
     * Caller is responsible for triggering a per-layer canvas rebuild
     * after updating this list.
     */
    public setRampPolygons(
        ramps: { polygon: number[][]; fromLayer: number; toLayer: number; renderExtension: number; }[],
    ): void {
        this.renderState.setRampPolygons(ramps);
    }

    /**
     * E11.1 — Render ONLY chunks belonging to `targetLayer` (plus the
     * legacy primary bounds, but only when targetLayer === 0 and primary
     * isn't suppressed). Each target layer can then live on its own
     * offscreen canvas and be composited with per-layer alpha.
     */
    public drawLayer(ctx: CanvasRenderingContext2D, targetLayer: number): void {
        this.renderState.drawLayer(ctx, targetLayer, this.boundaries, this.layerGeo);
    }

    /**
     * E11.1 — Min distance from (x, y) to any chunk belonging to `layer`.
     * Negative when (x, y) is inside one of those chunks (depth = how far
     * past the nearest edge). +Infinity when no chunks for that layer.
     * Used by WorldRenderer to lerp per-layer alpha as the local player
     * approaches a bridge polygon from below.
     */
    public distanceToLayerChunks(x: number, y: number, layer: number): number {
        return this.layerGeo.distanceToLayerChunks(x, y, layer);
    }

    getWallHit(car): WallHit {
        const carLayer = (car?.layer ?? 0) | 0;
        const extra = this.layerGeo.getCollisionForLayer(carLayer);
        const collision: LayerCollision = extra ?? (
            (carLayer === 0 && !this.layerGeo.isPrimarySuppressed())
                ? { boundaries: this.boundaries, ringAreas: this.ringAreas, outerIndex: this.outerIndex, inwardSign: this.inwardSign, kind: 'outerWithHoles' }
                : { boundaries: [], ringAreas: [], outerIndex: 0, inwardSign: [], kind: 'ribbons' }
        );
        return getWallHit(collision, car.position, car.carType.dimensions.length / 2);
    }

    draw(ctx: CanvasRenderingContext2D) {
        this.renderState.draw(ctx, this.boundaries, this.layerGeo);
    }

    // Optional public setters for runtime tuning:
    setSmoothTension(t: number): void {
        this.renderState.setSmoothTension(t, this.boundaries);
    }

    setUseSmoothRendering(use: boolean): void {
        this.renderState.setUseSmoothRendering(use);
    }

    // E34.1 — pure helper moved to `./trackGeometryQueries`. Thin
    // wrapper so internal callers continue to compile.
    private computeSignedArea(points: number[][]): number {
        return computeSignedArea(points);
    }
}

export default Track;
