import {constrain, Dimensions} from "../../utils/Utils";
import Vector from "../../utils/Vector"
import {drawPolylineShape, drawCRSplinePath, drawCRSplineOpen} from "./PlayfieldUtils";
import { SampleAnnotation } from "../../editor/LayerChunker";
import {createShader, createProgram, createTexture} from "../../utils/WebGLUtils";
import { Checkpoint, computeCheckpoints } from "../../race/CheckpointGenerator";
import { TerrainFeature } from "../../editor/EditorState";
import { MountainRing } from "../../editor/mountainTerrain";
import { MountainBlob } from "../../editor/mountainMetaball";
import { StreetLamp } from "../../decor/streetLamps";
import { TrackStreetLamps } from "./TrackStreetLamps";
import { PointLightGL, OccluderPolygon, PointLight } from "../../render/PointLightGL";
import { HEIGHT_PER_LAYER as HEIGHT_PER_LAYER_FOR_LIGHTING } from "../../render/geometry";
import { closestPointOnLine, computeSignedArea } from "./trackGeometryQueries";
import { TrackTerrainFeatures } from "./TrackTerrainFeatures";
import { TrackLightingBake } from "./TrackLightingBake";
import { TrackLayerGeometry, LayerCollision } from "./TrackLayerGeometry";
import { TrackRenderState } from "./TrackRenderState";
const LIGHTING_BAKE_AUTO_THRESHOLD_MS = 200;
const LIGHTING_BAKE_TIME_KEY_PREFIX = 'lighting_bake_ms__';
const LIGHTING_BAKE_RES_FACTOR = 0.5; // bake at half-res of map size

/**
 * E18.4 — build the per-canvas carve quad for one ramp polygon.
 *
 * `poly` is the gameplay polygon emitted by buildSeamPolygon
 * (LayerChunker.ts): v0,v3 sit on the fromLayer side, v1,v2 on the
 * toLayer side. We extend the *opposite* side outward by `extension`
 * along the road tangent so the chunker's overlap stub on this canvas
 * (which always extends past the seam into the other layer's
 * direction) is fully carved out, while the visible warp — which uses
 * the original `poly` — never crosses into this canvas's legitimate
 * road area.
 *
 * `isFromCanvas = true` means we're carving the canvas for `fromLayer`,
 * so we push v1,v2 outward toward the toLayer side. Otherwise we push
 * v0,v3 toward the fromLayer side.
 */
// Half of the chunk wall stroke (lineWidth in drawLayer, 20 world units)
// plus a couple units of slack. The carve has to extend at least this
// far past the chunk's outer/inner polyline (which is at ±halfWidth) or
// the outer half of the stroke survives as a clean leftover line.
const WALL_HALF_STROKE = 12;

export function buildCarvePolygon(poly: number[][], extension: number, isFromCanvas: boolean): number[][] {
    // Tangent direction = midpoint(v1,v2) − midpoint(v0,v3), unit-length.
    const aX = (poly[0][0] + poly[3][0]) * 0.5;
    const aY = (poly[0][1] + poly[3][1]) * 0.5;
    const bX = (poly[1][0] + poly[2][0]) * 0.5;
    const bY = (poly[1][1] + poly[2][1]) * 0.5;
    let tx = bX - aX;
    let ty = bY - aY;
    const tLen = Math.hypot(tx, ty);
    if (tLen === 0) return poly;
    tx /= tLen;
    ty /= tLen;
    // Normal = perpendicular to tangent. v0/v1 are on +n; v2/v3 on −n.
    const nx = -ty;
    const ny = tx;
    const dx = (isFromCanvas ? +1 : -1) * tx * extension;
    const dy = (isFromCanvas ? +1 : -1) * ty * extension;
    const nxPad = nx * WALL_HALF_STROKE;
    const nyPad = ny * WALL_HALF_STROKE;
    // Push v1,v2 toward toLayer when carving fromLayer's canvas; push
    // v0,v3 toward fromLayer when carving toLayer's canvas. Also push
    // the +n pair outward in +n and the −n pair outward in −n so the
    // chunk's wall stroke (which straddles the polyline by ±lineWidth/2)
    // is removed cleanly.
    if (isFromCanvas) {
        return [
            [poly[0][0] + nxPad,      poly[0][1] + nyPad],
            [poly[1][0] + dx + nxPad, poly[1][1] + dy + nyPad],
            [poly[2][0] + dx - nxPad, poly[2][1] + dy - nyPad],
            [poly[3][0] - nxPad,      poly[3][1] - nyPad],
        ];
    }
    return [
        [poly[0][0] + dx + nxPad, poly[0][1] + dy + nyPad],
        [poly[1][0] + nxPad,      poly[1][1] + nyPad],
        [poly[2][0] - nxPad,      poly[2][1] - nyPad],
        [poly[3][0] + dx - nxPad, poly[3][1] + dy - nyPad],
    ];
}


interface WallHit {
    distance: number;
    normalVector: Vector;
    wallStart: Vector;
    wallEnd: Vector;
}

// E34.2 — LayerCollision moved to TrackLayerGeometry.ts; imported above.

class Track {
    name: string;
    boundaries: number[][][];
    mapSize: Dimensions
    program: WebGLProgram;
    resolutionLocation: WebGLUniformLocation;
    distanceFieldLocation: WebGLUniformLocation;
    color1Location: WebGLUniformLocation;
    color2Location: WebGLUniformLocation;
    texture: WebGLTexture;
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

    constructor(name: string,trackCtx: CanvasRenderingContext2D, mapSize: Dimensions, boundaries: number[][][]) {
        this.mapSize = mapSize;
        this.boundaries = boundaries;
        // this.draw(trackCtx);

        // const vertexShaderSource = `
        //     attribute vec2 a_position;
        //     void main() {
        //         gl_Position = vec4(a_position, 0.0, 1.0);
        //     }
        // `;
        //
        // const fragmentShaderSource = `
        //     precision mediump float;
        //     void main() {
        //         gl_FragColor = vec4(1.0, 0.0, 0.0, 1.0); // red color
        //     }
        // `;
        // // Create the WebGL context and program
        // const gl = trackCanvas.getContext('webgl');
        // console.log("gl", gl)
        // if (!gl) {
        //     throw new Error("Unabl:)e to create WebGL context. Your browser or machine may not support it.");
        // }
        // const vertexShader = createShader(gl, gl.VERTEX_SHADER, vertexShaderSource);
        // const fragmentShader = createShader(gl, gl.FRAGMENT_SHADER, fragmentShaderSource);
        // this.program = createProgram(gl, vertexShader, fragmentShader);
        //
        // // Get the uniform locations
        // this.resolutionLocation = gl.getUniformLocation(this.program, "u_resolution");
        // this.distanceFieldLocation = gl.getUniformLocation(this.program, "u_distanceField");
        // this.color1Location = gl.getUniformLocation(this.program, "u_color1");
        // this.color2Location = gl.getUniformLocation(this.program, "u_color2");
        //
        // // Create the texture for the distance field
        // const distanceField = this.createDistanceField();
        // const {width, height} = this.mapSize;
        // this.texture = createTexture(gl, distanceField, width, height);
    }

    setBounds(boundaries: number[][][], ctx: CanvasRenderingContext2D) {
        this.boundaries = boundaries;
        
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

    /** Per-region closed ring boundaries (for fill / minimap). Empty when not chunked. */
    public getExtraBoundariesForRender(): number[][][][] {
        return this.layerGeo.getBoundariesForRender();
    }

    /** Per-region open stroke polylines (parallel to boundaries). May contain undefined for legacy regions. */
    public getExtraStrokesForRender(): (number[][][] | undefined)[] {
        return this.layerGeo.getStrokesForRender();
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
        return this.layerGeo.geoLayerAt(x, y);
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
        ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
        ctx.fillStyle = 'rgb(60,60,60)';
        ctx.strokeStyle = 'rgb(0,0,0)';
        ctx.lineWidth = 20;
        ctx.lineJoin = 'round';
        ctx.lineCap = 'round';

        const bounds = this.layerGeo.getBoundariesForRender();
        const layers = this.layerGeo.getLayerForRender();
        const strokesArr = this.layerGeo.getStrokesForRender();
        const primarySuppressed = this.layerGeo.isPrimarySuppressed();
        const rs = this.renderState;

        // Pass 1 — fills (no clipping; fill extends under higher bridges
        // so the lower road is visible when the bridge fades on approach).
        if (targetLayer === 0 && !primarySuppressed) {
            if (rs.useSmoothRendering && rs.smoothPath) {
                ctx.fill(rs.smoothPath, 'evenodd');
            } else {
                drawPolylineShape(ctx, this.boundaries, 1);
            }
        }
        // E18.4 — legacy drop-shadow under layer>0 chunks (offset 14,14
        // black silhouette) retired. Its (+14,+14) halo poked out past
        // the carve at every ramp seam — visible as dark blobs at the
        // HIGH-road corners of the warp. The proper E19 shadow pass
        // already projects per-layer height to a real ground shadow on
        // the LOW road, so this legacy cue is redundant cruft now.
        for (let i = 0; i < bounds.length; i++) {
            if ((layers[i] ?? 0) !== targetLayer) continue;
            const path = drawCRSplinePath(bounds[i], 1, rs.smoothTension);
            ctx.fill(path, 'evenodd');
        }

        // E17 — road grain. Painted on the road fill but BELOW walls
        // so wall strokes stay crisp. Clipped to this layer's road
        // shape so ticks don't bleed outside the asphalt.
        rs.drawRoadGrain(ctx, targetLayer, this.layerGeo);

        // Pass 2 — walls, clipped to the area NOT covered by any HIGHER
        // layer's chunk. Without this, a layer-0 wall passing under a
        // layer-1 bridge would visibly cross the bridge's own wall at the
        // X intersection (and would peek through when the bridge fades
        // for approach). Fills are intentionally NOT clipped — see Pass 1.
        const higherPaths: Path2D[] = [];
        for (let i = 0; i < bounds.length; i++) {
            if ((layers[i] ?? 0) <= targetLayer) continue;
            higherPaths.push(drawCRSplinePath(bounds[i], 1, rs.smoothTension));
        }
        if (higherPaths.length > 0) {
            ctx.save();
            const clipPath = new Path2D();
            clipPath.rect(0, 0, ctx.canvas.width, ctx.canvas.height);
            for (const p of higherPaths) clipPath.addPath(p);
            ctx.clip(clipPath, 'evenodd');
        }

        if (targetLayer === 0 && !primarySuppressed) {
            if (rs.useSmoothRendering && rs.smoothPath) {
                ctx.stroke(rs.smoothPath);
            }
        }
        for (let i = 0; i < bounds.length; i++) {
            if ((layers[i] ?? 0) !== targetLayer) continue;
            const strokes = strokesArr[i];
            if (strokes) {
                for (const line of strokes) {
                    ctx.stroke(drawCRSplineOpen(line, 1, rs.smoothTension));
                }
            } else {
                const path = drawCRSplinePath(bounds[i], 1, rs.smoothTension);
                ctx.stroke(path);
            }
        }

        if (higherPaths.length > 0) ctx.restore();
        // E15 — mountain rings are NOT painted here; WorldRenderer
        // paints them directly per layer in the composite pass to avoid
        // allocating per-layer canvases for terrain-only layers.

        // E18.4 — carve each ramp out of this layer's canvas. The carve
        // extends the gameplay polygon in the direction of the *other*
        // layer by renderExtension, so the chunker's ribbon overlap
        // (which always pokes past the seam into the other layer's
        // territory) is removed without the visible warp ever crossing
        // back into this canvas's legitimate road area.
        if (rs.rampPolygons.length > 0) {
            ctx.save();
            ctx.globalCompositeOperation = 'destination-out';
            ctx.fillStyle = '#000';
            for (const ramp of rs.rampPolygons) {
                const poly = ramp.polygon;
                if (poly.length < 4) continue;
                const isFromCanvas = ramp.fromLayer === targetLayer;
                const isToCanvas = ramp.toLayer === targetLayer;
                if (!isFromCanvas && !isToCanvas) continue;
                const carve = buildCarvePolygon(poly, ramp.renderExtension, isFromCanvas);
                ctx.beginPath();
                ctx.moveTo(carve[0][0], carve[0][1]);
                for (let i = 1; i < carve.length; i++) ctx.lineTo(carve[i][0], carve[i][1]);
                ctx.closePath();
                ctx.fill();
            }
            ctx.restore();
        }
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

        // Chunked ribbons: walk OPEN walls (outer + inner polylines, no wrap)
        // so the invisible cap edges don't block the car as it crosses a
        // chunk seam. Each wall is one open polyline; the inward normal
        // comes from the originating ring's winding (signed area) which we
        // recover from inwardSign — outer (forward-traced) carries +1, inner
        // (reverse-traced) carries -1 in the chunker's ribbon convention.
        if (collision.kind === 'ribbons' && collision.walls && collision.walls.length > 0) {
            const carPos = car.position;
            const half = car.carType.dimensions.length / 2;
            for (let w = 0; w < collision.walls.length; w++) {
                const wall = collision.walls[w];
                // Even wall index = outer (left of centerline); odd = inner.
                // For both, inward = toward the centerline = into the ribbon.
                // generateOpenRibbon places outer at +90° rotation of tangent
                // and inner at -90°; the inward normal of an edge is the
                // direction pointing back toward the centerline.
                const isOuter = (w % 2) === 0;
                for (let i = 0; i < wall.length - 1; i++) {
                    const start = new Vector(wall[i][0], wall[i][1]);
                    const end = new Vector(wall[i + 1][0], wall[i + 1][1]);
                    const lineDist = Vector.dist(carPos, this.closestPointOnLine(start, end, carPos));
                    if (lineDist < half) {
                        const bv = Vector.sub(end, start);
                        // Inward normal: outer wall points toward inner (right of forward),
                        // inner wall points toward outer (left of forward).
                        let n = new Vector(isOuter ? bv.y : -bv.y, isOuter ? -bv.x : bv.x);
                        n = n.normalize();
                        return { distance: lineDist, normalVector: n, wallStart: start, wallEnd: end };
                    }
                }
            }
            return null;
        }

        for (let side = 0; side < collision.boundaries.length; side++) {
            const sideBoundaries = collision.boundaries[side];
            // Close the ring: include the edge from last → first.
            for (let i = 0; i < sideBoundaries.length; i++) {
                const a = sideBoundaries[i];
                const b = sideBoundaries[(i + 1) % sideBoundaries.length];
                const start = new Vector(a[0], a[1]);
                const end = new Vector(b[0], b[1]);
                const carPos = car.position;

                const lineDist = Vector.dist(carPos, this.closestPointOnLine(start, end, carPos));

                if (lineDist < car.carType.dimensions.length / 2) {
                    const boundaryVector = Vector.sub(end, start);
                    let normalVector = new Vector(-boundaryVector.y, boundaryVector.x);
                    normalVector = normalVector.mult(collision.inwardSign[side] || 1);
                    // Only flip for legacy outer/holes topology — chunked
                    // ribbons are each self-contained closed loops.
                    if (collision.kind === 'outerWithHoles' && side !== collision.outerIndex) {
                        normalVector = normalVector.mult(-1);
                    }
                    normalVector = normalVector.normalize();

                    return {
                        distance: lineDist,
                        normalVector,
                        wallStart: start,
                        wallEnd: end,
                    };
                }
            }
        }

        return null;
    }

    draw(ctx: CanvasRenderingContext2D) {
        ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);

        // Set the style for the track
        ctx.fillStyle = 'rgb(60,60,60)';
        ctx.strokeStyle = 'rgb(0,0,0)';
        ctx.lineWidth = 20;
        ctx.lineJoin = 'round';
        ctx.lineCap = 'round';

        const rs = this.renderState;
        if (!this.layerGeo.isPrimarySuppressed()) {
            if (rs.useSmoothRendering && rs.smoothPath) {
                // Even-odd rule keeps inner rings as holes
                ctx.fill(rs.smoothPath, 'evenodd');
                ctx.stroke(rs.smoothPath);
            } else {
                drawPolylineShape(ctx, this.boundaries, 1);
            }
        }

        // E07.2 / fig-8 fix: paint per-layer regions. When suppressPrimary is
        // true these carry the entire track surface (including layer 0).
        // Pass 1 — fills, in render order (bottom layers first, so higher
        // layers overpaint lower ones). For layers > 0 (bridges), paint a
        // soft drop shadow first — offset down-right in world units — so
        // the bridge visibly sits ABOVE the lobe at crossings (P016).
        const bounds = this.layerGeo.getBoundariesForRender();
        const layersArr = this.layerGeo.getLayerForRender();
        const strokesArr = this.layerGeo.getStrokesForRender();
        const baseFill = 'rgb(60,60,60)';
        const shadowOffset = 14; // world units; reads as a clear drop at any zoom
        for (let i = 0; i < bounds.length; i++) {
            const layer = layersArr[i] ?? 0;
            const path = drawCRSplinePath(bounds[i], 1, rs.smoothTension);
            if (layer > 0) {
                ctx.save();
                ctx.translate(shadowOffset, shadowOffset);
                ctx.fillStyle = 'rgba(0,0,0,0.45)';
                ctx.fill(path, 'evenodd');
                ctx.restore();
            }
            ctx.fillStyle = baseFill;
            ctx.fill(path, 'evenodd');
        }
        // Pass 2 — strokes. When the region carries open `strokes`
        // polylines (chunked ribbons), stroke ONLY those so cap edges
        // stay invisible. Otherwise fall back to stroking the closed
        // boundary. Done after all fills so strokes always sit on top.
        for (let i = 0; i < bounds.length; i++) {
            const strokes = strokesArr[i];
            if (strokes) {
                for (const line of strokes) {
                    ctx.stroke(drawCRSplineOpen(line, 1, rs.smoothTension));
                }
            } else {
                const path = drawCRSplinePath(bounds[i], 1, rs.smoothTension);
                ctx.stroke(path);
            }
        }


        // const gl = ctx.canvas.getContext('webgl');
        // gl.useProgram(this.program);
        // gl.uniform2f(this.resolutionLocation, ctx.canvas.width, ctx.canvas.height);
        // gl.uniform1i(this.distanceFieldLocation, 0);  // Texture unit 0
        // gl.uniform4f(this.color1Location, 1, 0, 0, 1);  // Replace with your actual colors
        // gl.uniform4f(this.color2Location, 0, 0, 1, 1);  // Replace with your actual colors
        //
        // // Bind the texture and draw the track
        // gl.activeTexture(gl.TEXTURE0);
        // gl.bindTexture(gl.TEXTURE_2D, this.texture);
        // gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }

    createDistanceField(): Float32Array {
        const {width, height} = this.mapSize;

        let distanceField = new Float32Array(width * height);

        // Loop over each pixel in the track
        for (let y = 0; y < height; y++) {
            for (let x = 0; x < width; x++) {
                let minDist = Infinity;
                let point = new Vector(x, y);

                // Iterate over each boundary line
                for (let side = 0; side < this.boundaries.length; side++) {
                    let sideBoundaries = this.boundaries[side]
                    for (let i = 0; i < sideBoundaries.length - 1; i++) {
                        let start = new Vector(sideBoundaries[i][0], sideBoundaries[i][1]);
                        let end = new Vector(sideBoundaries[i + 1][0], sideBoundaries[i + 1][1]);

                        let closestPoint = this.closestPointOnLine(start, end, point);
                        let dist = Vector.dist(point, closestPoint);

                        if (dist < minDist) {
                            minDist = dist;
                        }
                    }
                }

                // Write the minimum distance to the distance field
                distanceField[y * width + x] = minDist;
            }
        }

        return distanceField;
    }


    // E34.1 — pure helper moved to `./trackGeometryQueries`. Kept as
    // a thin instance method so call sites that use `this.closestPointOnLine`
    // still compile; can be removed once getWallHit moves off Track.
    closestPointOnLine(start: Vector, end: Vector, point: Vector): Vector {
        return closestPointOnLine(start, end, point);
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
