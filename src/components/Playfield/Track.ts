import {constrain, Dimensions} from "../../utils/Utils";
import Vector from "../../utils/Vector"
import {drawPolylineShape, drawCRSplinePath, drawCRSplineOpen} from "./PlayfieldUtils";
import { SampleAnnotation } from "../../editor/LayerChunker";
import {createShader, createProgram, createTexture} from "../../utils/WebGLUtils";
import { Checkpoint, computeCheckpoints } from "../../race/CheckpointGenerator";
import { TerrainFeature } from "../../editor/EditorState";
import { expandMountainRings, mountainLayers, MountainRing } from "../../editor/mountainTerrain";
import { computeMountainBlobs, MountainBlob } from "../../editor/mountainMetaball";
import { pointInPolygon, pointToSegmentDistance } from "../../utils/GeometryUtils";
import { placeLampsAlongCenterline, StreetLamp } from "../../decor/streetLamps";
import { PointLightGL, OccluderPolygon, PointLight } from "../../render/PointLightGL";

// E24.4 — KEEP IN SYNC with WorldRenderer's HEIGHT_PER_LAYER. World
// units of vertical height per integer layer. Used by the lighting
// bake to position lamps + occluders in 3D for point-light projection.
const HEIGHT_PER_LAYER_FOR_LIGHTING = 50;
const LIGHTING_BAKE_AUTO_THRESHOLD_MS = 200;
const LIGHTING_BAKE_TIME_KEY_PREFIX = 'lighting_bake_ms__';
const LIGHTING_BAKE_RES_FACTOR = 0.5; // bake at half-res of map size

// E17 — road grain tuning. Tweak here for global look adjustments.
const GRAIN_STRIDE = 1;                  // every Nth centerline sample
const GRAIN_DASH: [number, number] = [12, 7];
const GRAIN_LINE_WIDTH = 1.5;
const GRAIN_CENTER_ALPHA = 0.22;         // peak alpha at the road's centerline
const GRAIN_EDGE_ALPHA = 0.0;            // fades to fully transparent at the road edges
// Slightly lighter than the road fill rgb(60,60,60) so ticks read as
// "highlight" rather than "shadow" against the road. Keep this close
// to the road colour — too bright and it looks like a debug overlay.
const GRAIN_RGB = '110,110,110';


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

interface LayerCollision {
    boundaries: number[][][];
    ringAreas: number[];
    outerIndex: number;
    inwardSign: number[];
    /**
     * Topology hint. 'outerWithHoles' = legacy primary bounds where the
     * largest ring is the outer track and smaller rings are inner islands
     * (collision normals get flipped on the holes). 'ribbons' = each ring
     * is an independent closed ribbon (e.g. fig-8 lobe arcs); never flip.
     */
    kind: 'outerWithHoles' | 'ribbons';
    /**
     * Open polylines used for COLLISION (parallel to boundaries). When
     * present, getWallHit walks these instead of the closed boundary —
     * skips the cap edges that would block the car at chunk seams. Same
     * shape as the render-side `strokes` (outer + inner per ribbon).
     */
    walls?: number[][][];
}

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
    // Layer 0 is the primary track (above). Other layers (bridges, tunnels)
    // are added via setExtraRegions().
    private extraLayers: Map<number, LayerCollision> = new Map();
    private extraBoundariesForRender: number[][][][] = [];
    // Optional open polylines (per region, parallel to extraBoundariesForRender).
    // When present they're stroked instead of the closed boundary, so cap
    // edges don't render as visible black lines.
    private extraStrokesForRender: (number[][][] | undefined)[] = [];
    // P016 — layer of each render entry (parallel to the two arrays above).
    // Used by `draw()` to paint a drop shadow under higher-layer ribbons so
    // bridges visibly sit above the lobes at crossings.
    private extraLayerForRender: number[] = [];
    // E14.3 — per-chunk bridgeOver flag, parallel to the arrays above.
    // True iff the chunk's polygon contains at least one centerline sample
    // of a DIFFERENT layer. Used by isUnderRealBridgeCrossing.
    private extraBridgeOverForRender: boolean[] = [];
    // E15 — procedural terrain (mountains). Painted PER FRAME by
    // WorldRenderer.compositeTrack inside the per-layer parallax
    // transform — NOT baked into per-layer canvases (which would
    // allocate huge map-sized canvases for every layer a feature
    // touches; with 20 mountains spanning 16 layers that was Gigabytes).
    private terrainFeatures: TerrainFeature[] = [];
    // Rings precomputed at setTerrainFeatures, grouped by layer for
    // O(rings-at-this-layer) lookup per frame.
    private terrainRingsByLayer: Map<number, MountainRing[]> = new Map();
    // P037 — Per-layer metaball blobs (organic merged silhouettes).
    // Computed in setTerrainFeatures alongside the rings. The visual
    // render path reads blobs; the shadow caster path still reads
    // rings (will transition to blobs in a follow-up patch).
    private mountainBlobsByLayer: Map<number, MountainBlob[]> = new Map();
    // E12.2 — centerline samples (world units) + their bridgeOver / layer
    // annotations, captured at chunker run-time and forwarded by Game so
    // the runtime can ask "what layer am I heading into?" without
    // re-running the chunker per frame.
    private centerlineSamples: { x: number; y: number }[] = [];
    private centerlineAnnotations: SampleAnnotation[] = [];
    // E24.1 — auto-placed street lamps along the centerline. Rebuilt
    // whenever setCenterlineAnnotations runs.
    private streetLamps: StreetLamp[] = [];
    // P078 — spacing was 240 (too dense, the road looked over-lit at
    // night). Bumped to 1200 per user — 5× sparser, each lamp now
    // owns its own pool of light.
    private static readonly STREET_LAMP_SPACING = 1200;
    // E24.4 — point-light bake. One canvas per road layer (the receiver).
    private lightingCanvases: Map<number, HTMLCanvasElement> = new Map();
    // P086 — second copy with ramp polygons carved (alpha=0 inside ramp
    // world-space). Used by the FLAT per-layer composite so it can't
    // paint inside the ramp area at any parallax. The original
    // (lightingCanvases) stays intact for the per-ramp warp sampler.
    private lightingCanvasesForFlat: Map<number, HTMLCanvasElement> = new Map();
    // P087 — single dedicated lit canvas for the per-ramp WARP sampler.
    // Baked from ALL lamps (no layer filter), masked to the union of all
    // ramp polygons. Replaces the dual sample of per-layer canvases that
    // double-counted lamps in the chunk-overlap zone (HI lamp baked into
    // BOTH lo and hi canvases → 2× contribution where chunks overlap →
    // visible "3 disjoint light layers" artifact on the ramp surface).
    private rampLitCanvas: HTMLCanvasElement | null = null;
    private lightingBakeMs: number | null = null;
    private lightingGL: PointLightGL | null = null;
    private lightingTrackName: string = '';
    // E27 — actual world rect the lit canvas covers. Computed from
    // lamp + centerline extent so we don't trust the bundle's
    // potentially-too-small mapSize.
    private lightingWorldRect: { x: number; y: number; w: number; h: number } | null = null;
    // E17 — width metadata for road grain. halfWidth in world units;
    // widthSeries is per-sample multipliers from EditorState's
    // widthProfile (so per-node widthScale survives into the grain).
    private centerlineHalfWidth: number = 0;
    private centerlineWidthSeries: number[] = [];
    // E18.4 — ramp metadata (world units). Each entry's `polygon` is a
    // 4-vertex quad (vertex order from buildSeamPolygon: v0/v3 on
    // fromLayer side, v1/v2 on toLayer side). drawLayer derives a
    // per-canvas carve polygon that extends `renderExtension` units
    // toward the *opposite* layer, so the chunker's 2-sample ribbon
    // overlap is hidden without the visible ramp overlay chewing into
    // either neighbor road.
    private rampPolygons: { polygon: number[][]; fromLayer: number; toLayer: number; renderExtension: number; }[] = [];
    
    // Smooth rendering cache
    private smoothPath: Path2D | null = null;
    private smoothTension: number = 0.5;
    private useSmoothRendering: boolean = true;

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
        this.rebuildSmoothPath();
        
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
        this.extraLayers.clear();
        this.extraBoundariesForRender = [];
        this.extraStrokesForRender = [];
        this.extraLayerForRender = [];
        this.extraBridgeOverForRender = [];
        // Render bottom-up so higher layers (bridges) paint over lower
        // ones (lobe surfaces) — covers the chunk caps that would
        // otherwise show as black strokes inside the track.
        const sortedRegions = [...regions].sort((a, b) => a.layer - b.layer);
        for (const region of sortedRegions) {
            const ringAreas = region.boundaries.map(ring => this.computeSignedArea(ring));
            const outerIndex = ringAreas.reduce((maxIdx, area, idx, areas) =>
                Math.abs(area) > Math.abs(areas[maxIdx]) ? idx : maxIdx, 0);
            const inwardSign = ringAreas.map(area => area >= 0 ? 1 : -1);

            const existing = this.extraLayers.get(region.layer);
            if (existing) {
                // Merge: append all rings to the existing layer's data.
                existing.boundaries.push(...region.boundaries);
                existing.ringAreas.push(...ringAreas);
                existing.inwardSign.push(...inwardSign);
                if (region.strokes) {
                    existing.walls = [...(existing.walls ?? []), ...region.strokes];
                }
                // outerIndex stays — pick the largest absolute area across all rings.
                const absAreas = existing.ringAreas.map(a => Math.abs(a));
                existing.outerIndex = absAreas.indexOf(Math.max(...absAreas));
            } else {
                this.extraLayers.set(region.layer, {
                    boundaries: [...region.boundaries],
                    ringAreas: [...ringAreas],
                    outerIndex,
                    inwardSign: [...inwardSign],
                    kind: 'ribbons',
                    walls: region.strokes ? [...region.strokes] : undefined,
                });
            }
            this.extraBoundariesForRender.push(region.boundaries);
            this.extraStrokesForRender.push(region.strokes);
            this.extraLayerForRender.push(region.layer);
            this.extraBridgeOverForRender.push(region.bridgeOver ?? false);
        }
    }

    /**
     * When the chunker emits layer-0 regions (e.g., a figure-8), the legacy
     * primary bounds must be skipped — they're broken because the
     * single-loop bounds generator can't handle self-crossing centerlines.
     */
    setSuppressPrimary(suppress: boolean): void {
        this.suppressPrimary = suppress;
    }
    private suppressPrimary: boolean = false;

    /** True iff chunked extra regions carry the entire surface (legacy primary bounds skipped). */
    public isPrimarySuppressed(): boolean {
        return this.suppressPrimary;
    }

    /** Per-region closed ring boundaries (for fill / minimap). Empty when not chunked. */
    public getExtraBoundariesForRender(): number[][][][] {
        return this.extraBoundariesForRender;
    }

    /** Per-region open stroke polylines (parallel to boundaries). May contain undefined for legacy regions. */
    public getExtraStrokesForRender(): (number[][][] | undefined)[] {
        return this.extraStrokesForRender;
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
        if (this.extraLayers.size === 0) return null;
        let bestLayer: number | null = null;
        for (const [layer, data] of this.extraLayers) {
            for (const ring of data.boundaries) {
                if (pointInPolygon(x, y, ring)) {
                    if (bestLayer === null || layer > bestLayer) bestLayer = layer;
                    break;
                }
            }
        }
        return bestLayer;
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
        if (samples.length !== annotations.length) {
            throw new Error(`setCenterlineAnnotations: samples (${samples.length}) and annotations (${annotations.length}) length mismatch`);
        }
        this.centerlineSamples = samples;
        this.centerlineAnnotations = annotations;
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
        this.centerlineHalfWidth = halfWidthWorld;
        this.centerlineWidthSeries = widthSeries;
    }

    /**
     * E21.1 — Read-only centerline data shaped for the collectible
     * spawn helper. Returns the same arrays held privately; callers
     * must not mutate them.
     */
    public getCenterlineForSpawn(): { samples: { x: number; y: number }[]; widthSeries: number[]; halfWidth: number } {
        return {
            samples: this.centerlineSamples,
            widthSeries: this.centerlineWidthSeries,
            halfWidth: this.centerlineHalfWidth,
        };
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
        // The cached PointLightGL canvas was sized to the OLD mapSize —
        // drop it so the next bake allocates one matching the new bounds.
        if (this.lightingGL) {
            this.lightingGL.dispose();
            this.lightingGL = null;
        }
        this.lightingCanvases.clear();
        this.lightingCanvasesForFlat.clear();
        this.rampLitCanvas = null;
    }

    /** E24.1 — auto-placed street lamps from the current centerline. */
    public getStreetLamps(): readonly StreetLamp[] {
        return this.streetLamps;
    }

    /** P084 — ramp polygons (for the night-light clip in compositeTrack). */
    public getRampPolygons(): ReadonlyArray<{ polygon: number[][]; fromLayer: number; toLayer: number; renderExtension: number }> {
        return this.rampPolygons;
    }

    /** E24.4 — baked lighting canvas for a receiver layer, if available. */
    public getLightingCanvas(layer: number): HTMLCanvasElement | null {
        return this.lightingCanvases.get(layer) ?? null;
    }

    /**
     * P086 — ramp-carved copy for the FLAT per-layer composite. Same as
     * getLightingCanvas but with all ramp polygons stamped out at world
     * coords. The flat composite uses this so the ramp area can never
     * paint at uniform per-layer parallax. The unmodified canvas is
     * still used by drawRampSurfaces' warp sampler.
     */
    public getLightingCanvasForFlat(layer: number): HTMLCanvasElement | null {
        return this.lightingCanvasesForFlat.get(layer) ?? this.lightingCanvases.get(layer) ?? null;
    }

    /**
     * P087 — single lit canvas for the per-ramp warp sampler. Baked from
     * ALL lamps (not filtered by layer), masked to the union of ramp
     * polygons. Sampled ONCE in drawRampSurfaces' warp pass so the ramp
     * surface receives one continuous lamp gradient — no double-count of
     * lamps that landed in BOTH adjacent chunks' per-layer canvases.
     */
    public getRampLitCanvas(): HTMLCanvasElement | null {
        return this.rampLitCanvas;
    }

    public getLastLightingBakeMs(): number | null {
        return this.lightingBakeMs;
    }

    /** E27 — actual world rect the lit canvases cover (>= mapSize, anchored on lamp/centerline extent). */
    public getLightingWorldRect(): { x: number; y: number; w: number; h: number } | null {
        return this.lightingWorldRect;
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
        if (this.streetLamps.length === 0) {
            this.lightingCanvases.clear();
        this.lightingCanvasesForFlat.clear();
        this.rampLitCanvas = null;
            return -1;
        }
        // Lazy-init GL helper (no-op when WebGL2 unavailable).
        if (!this.lightingGL) {
            this.lightingGL = new PointLightGL({
                width: Math.max(1, Math.floor(this.mapSize.width * LIGHTING_BAKE_RES_FACTOR)),
                height: Math.max(1, Math.floor(this.mapSize.height * LIGHTING_BAKE_RES_FACTOR)),
            });
        }
        if (!this.lightingGL.isEnabled()) {
            return -1;
        }
        if (!force && this.lightingTrackName) {
            const cachedKey = LIGHTING_BAKE_TIME_KEY_PREFIX + this.lightingTrackName;
            try {
                const cached = parseFloat(localStorage.getItem(cachedKey) ?? '');
                if (!Number.isNaN(cached) && cached > LIGHTING_BAKE_AUTO_THRESHOLD_MS) {
                    // Last time exceeded the auto-bake budget; user
                    // must press the editor "Rebake lighting" button.
                    return -1;
                }
            } catch { /* ignore */ }
        }

        const startedAt = (typeof performance !== 'undefined' && performance.now)
            ? performance.now()
            : Date.now();
        this.lightingCanvases.clear();
        this.lightingCanvasesForFlat.clear();
        this.rampLitCanvas = null;

        // E27 — compute the bake worldRect from the ACTUAL extent of
        // lamps + their radii instead of trusting this.mapSize. For
        // chunked tracks the bundle's mapSize is in EDITOR units (a
        // tiny number like 1200×800) while the rendered world coords
        // run much larger after scaling, so anchoring on mapSize put
        // every lamp outside the bake canvas → no light reached the
        // road. The new rect always contains every lamp's full radius.
        let bbMinX = Infinity, bbMinY = Infinity, bbMaxX = -Infinity, bbMaxY = -Infinity;
        for (const lamp of this.streetLamps) {
            const r = lamp.radius;
            if (lamp.x - r < bbMinX) bbMinX = lamp.x - r;
            if (lamp.y - r < bbMinY) bbMinY = lamp.y - r;
            if (lamp.x + r > bbMaxX) bbMaxX = lamp.x + r;
            if (lamp.y + r > bbMaxY) bbMaxY = lamp.y + r;
        }
        // Also include the existing centerline samples (their extent
        // bounds the road geometry that the mask Path2D needs).
        for (const s of this.centerlineSamples) {
            if (s.x < bbMinX) bbMinX = s.x;
            if (s.y < bbMinY) bbMinY = s.y;
            if (s.x > bbMaxX) bbMaxX = s.x;
            if (s.y > bbMaxY) bbMaxY = s.y;
        }
        const worldRect = {
            x: bbMinX,
            y: bbMinY,
            w: Math.max(1, bbMaxX - bbMinX),
            h: Math.max(1, bbMaxY - bbMinY),
        };
        // Cap canvas to a sane size so wide worlds don't blow memory.
        const MAX_BAKE_SIDE = 2048;
        const scale = Math.min(
            LIGHTING_BAKE_RES_FACTOR,
            MAX_BAKE_SIDE / Math.max(worldRect.w, worldRect.h),
        );
        const bakeW = Math.max(1, Math.floor(worldRect.w * scale));
        const bakeH = Math.max(1, Math.floor(worldRect.h * scale));
        // Reallocate the GL helper if the canvas size needs to grow.
        if (this.lightingGL && (this.lightingGL.getOutputCanvas().width !== bakeW || this.lightingGL.getOutputCanvas().height !== bakeH)) {
            this.lightingGL.dispose();
            this.lightingGL = null;
        }
        if (!this.lightingGL) {
            this.lightingGL = new PointLightGL({ width: bakeW, height: bakeH });
            if (!this.lightingGL.isEnabled()) return -1;
        }

        // All-occluder bridge polygons keyed by layer, gathered once.
        const occludersByLayer = new Map<number, { vertices: [number, number][]; topZ: number }[]>();
        for (let i = 0; i < this.extraBoundariesForRender.length; i++) {
            if (!this.extraBridgeOverForRender[i]) continue;
            const L = this.extraLayerForRender[i];
            const topZ = L * HEIGHT_PER_LAYER_FOR_LIGHTING;
            const list = occludersByLayer.get(L) ?? [];
            for (const ring of this.extraBoundariesForRender[i]) {
                if (ring.length < 3) continue;
                list.push({ vertices: ring.map(v => [v[0], v[1]] as [number, number]), topZ });
            }
            occludersByLayer.set(L, list);
        }

        const roadLayers = this.getRoadLayers();
        for (const receiverLayer of roadLayers) {
            const receiverZ = receiverLayer * HEIGHT_PER_LAYER_FOR_LIGHTING;
            // P079 — was `>` (skipped own-layer) which left the lamp's
            // own road dark; the only lit case was the underpass. Now
            // `>=` so a lamp on layer 1 also lights up layer 1 (its own
            // road). Per-lamp occluder filter inside PointLightGL.bake
            // already excludes same-layer or above-lamp occluders so
            // the lamp doesn't shadow itself.
            const lights: PointLight[] = this.streetLamps
                .filter(l => l.layer >= receiverLayer)
                .map(l => ({
                    x: l.x,
                    y: l.y,
                    height: l.layer * HEIGHT_PER_LAYER_FOR_LIGHTING + l.bulbHeight,
                    radius: l.radius,
                    colorCss: l.colorCss,
                }));
            if (lights.length === 0) continue;

            // Occluders: bridge polygons at layers between receiver and the highest lamp.
            const maxLampLayer = Math.max(...lights.map(l => l.height));
            const occluders: OccluderPolygon[] = [];
            for (const [L, list] of occludersByLayer) {
                const z = L * HEIGHT_PER_LAYER_FOR_LIGHTING;
                if (z > receiverZ && z < maxLampLayer) {
                    occluders.push(...list);
                }
            }

            const baked = this.lightingGL.bake(
                lights,
                occluders,
                receiverZ,
                worldRect,
                { width: bakeW, height: bakeH },
            );
            if (baked) {
                // E25.1 — mask the baked light to the receiver layer's
                // road shape so the runtime composite doesn't spill
                // light onto the surrounding void / space background.
                this.maskBakedToRoad(baked, receiverLayer, bakeW, bakeH, worldRect);
                this.lightingCanvases.set(receiverLayer, baked);
                // P086 — derive the flat-composite copy by cloning the
                // baked canvas and carving every ramp polygon out at
                // world coords. The flat per-layer composite then can't
                // paint inside the ramp area at any parallax — kills the
                // "overlapping light planes" artifact regardless of
                // screen-space polygon overlap or evenodd quirks.
                const carved = this.cloneAndCarveRamps(baked, worldRect, bakeW, bakeH);
                this.lightingCanvasesForFlat.set(receiverLayer, carved);
            }
        }
        this.lightingWorldRect = worldRect;

        // P087 — bake the dedicated ramp lighting canvas. Single bake
        // pass with ALL lamps at a receiver Z that averages the layers
        // each ramp spans. Masked to the union of ramp polygons (in
        // world coords) so it only has alpha where the ramp surface is.
        if (this.rampPolygons.length > 0 && this.lightingGL) {
            let zSum = 0, zN = 0;
            for (const r of this.rampPolygons) {
                zSum += (r.fromLayer + r.toLayer) * 0.5;
                zN++;
            }
            const rampReceiverZ = (zN > 0 ? zSum / zN : 0) * HEIGHT_PER_LAYER_FOR_LIGHTING;
            const rampLights: PointLight[] = this.streetLamps.map(l => ({
                x: l.x,
                y: l.y,
                height: l.layer * HEIGHT_PER_LAYER_FOR_LIGHTING + l.bulbHeight,
                radius: l.radius,
                colorCss: l.colorCss,
            }));
            // No occluders for the ramp bake — bridges/obstacles cast
            // their own shadows separately; the ramp surface lighting
            // should be a clean continuous gradient from every lamp.
            const baked = this.lightingGL.bake(
                rampLights, [],
                rampReceiverZ, worldRect,
                { width: bakeW, height: bakeH },
            );
            if (baked) {
                this.maskBakedToRampPolygons(baked, bakeW, bakeH, worldRect);
                this.rampLitCanvas = baked;
            }
        }

        const endedAt = (typeof performance !== 'undefined' && performance.now)
            ? performance.now()
            : Date.now();
        this.lightingBakeMs = endedAt - startedAt;

        if (this.lightingTrackName) {
            try {
                localStorage.setItem(
                    LIGHTING_BAKE_TIME_KEY_PREFIX + this.lightingTrackName,
                    String(Math.round(this.lightingBakeMs)),
                );
            } catch { /* ignore */ }
        }

        return this.lightingBakeMs;
    }

    /**
     * E25.1 — clip the baked lighting canvas to the receiver layer's
     * road shape with `destination-in`. Off-road pixels go to alpha 0
     * so the runtime composite (screen blend over the road surface)
     * has no contribution outside actual road pixels.
     */
    private maskBakedToRoad(
        baked: HTMLCanvasElement,
        layer: number,
        bakeW: number,
        bakeH: number,
        worldRect: { x: number; y: number; w: number; h: number },
    ): void {
        const ctx = baked.getContext('2d');
        if (!ctx) return;
        const sx = bakeW / worldRect.w;
        const sy = bakeH / worldRect.h;
        const ox = worldRect.x;
        const oy = worldRect.y;
        const path = new Path2D();
        let any = false;
        // Primary (layer 0) when not suppressed.
        if (layer === 0 && !this.suppressPrimary) {
            for (const ring of this.boundaries) {
                if (ring.length < 3) continue;
                path.moveTo((ring[0][0] - ox) * sx, (ring[0][1] - oy) * sy);
                for (let i = 1; i < ring.length; i++) {
                    path.lineTo((ring[i][0] - ox) * sx, (ring[i][1] - oy) * sy);
                }
                path.closePath();
                any = true;
            }
        }
        // Extra chunked regions for this layer.
        for (let i = 0; i < this.extraBoundariesForRender.length; i++) {
            if (this.extraLayerForRender[i] !== layer) continue;
            for (const ring of this.extraBoundariesForRender[i]) {
                if (ring.length < 3) continue;
                path.moveTo((ring[0][0] - ox) * sx, (ring[0][1] - oy) * sy);
                for (let j = 1; j < ring.length; j++) {
                    path.lineTo((ring[j][0] - ox) * sx, (ring[j][1] - oy) * sy);
                }
                path.closePath();
                any = true;
            }
        }
        if (!any) return;
        ctx.save();
        ctx.globalCompositeOperation = 'destination-in';
        ctx.fillStyle = 'rgb(0,0,0)';
        ctx.fill(path);
        ctx.restore();

        // NB: a separate, ramp-carved copy is built in cloneAndCarveRamps
        // for the FLAT per-layer composite (P086). Sampling the ramp
        // surface itself uses this original, untouched canvas so the
        // RampTrailGL warp pass still has light to paint onto the ramp.
    }

    /**
     * P087 — mask `baked` to the UNION of all ramp polygons (world
     * coords). Used by the per-ramp warp sampler so the ramp surface
     * gets light only where the ramp surface actually is.
     */
    private maskBakedToRampPolygons(
        baked: HTMLCanvasElement,
        bakeW: number,
        bakeH: number,
        worldRect: { x: number; y: number; w: number; h: number },
    ): void {
        const ctx = baked.getContext('2d');
        if (!ctx || this.rampPolygons.length === 0) return;
        const sxScale = bakeW / worldRect.w;
        const syScale = bakeH / worldRect.h;
        const ox = worldRect.x;
        const oy = worldRect.y;
        const path = new Path2D();
        for (const ramp of this.rampPolygons) {
            const p = ramp.polygon;
            if (p.length < 4) continue;
            path.moveTo((p[0][0] - ox) * sxScale, (p[0][1] - oy) * syScale);
            for (let i = 1; i < p.length; i++) {
                path.lineTo((p[i][0] - ox) * sxScale, (p[i][1] - oy) * syScale);
            }
            path.closePath();
        }
        ctx.save();
        ctx.globalCompositeOperation = 'destination-in';
        ctx.fillStyle = 'rgb(0,0,0)';
        ctx.fill(path);
        ctx.restore();
    }

    /**
     * P086 — copy the baked-and-road-masked canvas into a fresh canvas,
     * then carve every ramp polygon out of it at world coords (alpha 0
     * inside the polygon). The result is what the FLAT per-layer
     * composite reads, so any pixel that would otherwise fall inside a
     * ramp polygon at uniform per-layer parallax — and therefore appear
     * as a "second sheet" beside the warped ramp — is removed at bake
     * time. Works for arbitrarily many overlapping ramps; no fragile
     * screen-space clip needed.
     */
    private cloneAndCarveRamps(
        src: HTMLCanvasElement,
        worldRect: { x: number; y: number; w: number; h: number },
        bakeW: number,
        bakeH: number,
    ): HTMLCanvasElement {
        const dst = document.createElement('canvas');
        dst.width = bakeW;
        dst.height = bakeH;
        const dctx = dst.getContext('2d');
        if (!dctx) return src;
        dctx.drawImage(src, 0, 0);
        if (this.rampPolygons.length === 0) return dst;
        const sxScale = bakeW / worldRect.w;
        const syScale = bakeH / worldRect.h;
        const ox = worldRect.x;
        const oy = worldRect.y;
        const path = new Path2D();
        for (const ramp of this.rampPolygons) {
            const p = ramp.polygon;
            if (p.length < 4) continue;
            path.moveTo((p[0][0] - ox) * sxScale, (p[0][1] - oy) * syScale);
            for (let i = 1; i < p.length; i++) {
                path.lineTo((p[i][0] - ox) * sxScale, (p[i][1] - oy) * syScale);
            }
            path.closePath();
        }
        dctx.save();
        dctx.globalCompositeOperation = 'destination-out';
        dctx.fillStyle = 'rgb(0,0,0)';
        dctx.fill(path);
        dctx.restore();
        return dst;
    }

    private rebuildStreetLamps(): void {
        if (this.centerlineSamples.length < 2) {
            this.streetLamps = [];
            return;
        }
        // widthSeries / annotations may lag the samples install briefly;
        // fall back to constant-1 / layer-0 if they haven't arrived yet.
        const ws = this.centerlineWidthSeries.length === this.centerlineSamples.length
            ? this.centerlineWidthSeries
            : this.centerlineSamples.map(() => 1);
        const ann = this.centerlineAnnotations.length === this.centerlineSamples.length
            ? this.centerlineAnnotations
            : this.centerlineSamples.map(() => ({ layer: 0, bridgeOver: false } as SampleAnnotation));
        this.streetLamps = placeLampsAlongCenterline(
            {
                samples: this.centerlineSamples,
                widthSeries: ws,
                halfWidth: this.centerlineHalfWidth || 60,
                annotations: ann.map(a => ({ layer: a.layer })),
                // E25.2 — checkpoints carry the actual road-edge
                // intersections (cp.a + cp.b), so the placer can put
                // lamps right on the kerb instead of guessing from
                // halfWidth.
                checkpoints: this.checkpoints,
            },
            { spacing: Track.STREET_LAMP_SPACING },
        );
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
        for (let i = 0; i < this.extraBoundariesForRender.length; i++) {
            if (this.extraLayerForRender[i] !== higherLayer) continue;
            if (!this.extraBridgeOverForRender[i]) continue;
            const rings = this.extraBoundariesForRender[i];
            for (const ring of rings) {
                if (pointInPolygon(x, y, ring)) return true;
            }
        }
        return false;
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
        let bestDist = Infinity;
        let inside = false;
        for (let i = 0; i < this.extraBoundariesForRender.length; i++) {
            if (this.extraLayerForRender[i] !== higherLayer) continue;
            if (!this.extraBridgeOverForRender[i]) continue;
            for (const ring of this.extraBoundariesForRender[i]) {
                if (ring.length < 3) continue;
                if (pointInPolygon(x, y, ring)) inside = true;
                for (let i2 = 0, j = ring.length - 1; i2 < ring.length; j = i2++) {
                    const d = pointToSegmentDistance(x, y, ring[j][0], ring[j][1], ring[i2][0], ring[i2][1]);
                    if (d < bestDist) bestDist = d;
                }
            }
        }
        if (!Number.isFinite(bestDist)) return Infinity;
        return inside ? -bestDist : bestDist;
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
        if (!this.suppressPrimary) set.add(0);
        for (const l of this.extraLayerForRender) set.add(l);
        return [...set].sort((a, b) => a - b);
    }

    public getUsedRenderLayers(): number[] {
        const set = new Set<number>();
        if (!this.suppressPrimary) set.add(0);
        for (const l of this.extraLayerForRender) set.add(l);
        // E15 — terrain features can introduce layers that aren't backed
        // by any road chunk (e.g. a mountain at layer 3 on a flat track).
        // These are iterated by the composite pass so their rings get
        // painted, but DO NOT get their own canvas (see getRoadLayers).
        for (const t of this.terrainFeatures) {
            for (const L of mountainLayers(t)) set.add(L);
        }
        return [...set].sort((a, b) => a - b);
    }

    /**
     * E15 — Install procedural terrain features (mountains, etc.). Visual
     * only; collision still comes from chunk walls. Rings are
     * precomputed and grouped by layer for cheap per-frame lookup.
     */
    public setTerrainFeatures(features: TerrainFeature[]): void {
        this.terrainFeatures = features.map(t => ({ ...t }));
        this.terrainRingsByLayer.clear();
        for (const f of this.terrainFeatures) {
            const rings = expandMountainRings(f);
            for (const r of rings) {
                let arr = this.terrainRingsByLayer.get(r.layer);
                if (!arr) {
                    arr = [];
                    this.terrainRingsByLayer.set(r.layer, arr);
                }
                arr.push(r);
            }
        }
        // P037 — bake the metaball polygons once per terrain change.
        // Tracks load infrequently; cost is amortised across many
        // render frames (vs. ring-per-frame draws today).
        this.mountainBlobsByLayer = computeMountainBlobs(this.terrainFeatures);
    }

    /** Precomputed mountain rings whose layer matches; empty if none. */
    public getTerrainRingsForLayer(layer: number): MountainRing[] {
        return this.terrainRingsByLayer.get(layer) ?? [];
    }

    /** P037 — Precomputed metaball blobs at this layer; empty if none. */
    public getMountainBlobsForLayer(layer: number): MountainBlob[] {
        return this.mountainBlobsByLayer.get(layer) ?? [];
    }

    /**
     * P039 — Full per-layer blob map (read-only contract; the renderer
     * uses this to iterate every above-receiver layer for the shadow
     * caster pass without having to know the layer range upfront).
     */
    public getAllMountainBlobs(): ReadonlyMap<number, MountainBlob[]> {
        return this.mountainBlobsByLayer;
    }

    /** E19.3 — read-only access for the shadow pass. Each entry's
     *  baseRadius / position drives one shadow ellipse (not one per
     *  ring — that would double-darken on overlap). */
    public getTerrainFeatures(): TerrainFeature[] {
        return this.terrainFeatures;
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
        this.rampPolygons = ramps;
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

        // Pass 1 — fills (no clipping; fill extends under higher bridges
        // so the lower road is visible when the bridge fades on approach).
        if (targetLayer === 0 && !this.suppressPrimary) {
            if (this.useSmoothRendering && this.smoothPath) {
                ctx.fill(this.smoothPath, 'evenodd');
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
        for (let i = 0; i < this.extraBoundariesForRender.length; i++) {
            if ((this.extraLayerForRender[i] ?? 0) !== targetLayer) continue;
            const path = drawCRSplinePath(this.extraBoundariesForRender[i], 1, this.smoothTension);
            ctx.fill(path, 'evenodd');
        }

        // E17 — road grain. Painted on the road fill but BELOW walls
        // so wall strokes stay crisp. Clipped to this layer's road
        // shape so ticks don't bleed outside the asphalt.
        this.drawRoadGrain(ctx, targetLayer);

        // Pass 2 — walls, clipped to the area NOT covered by any HIGHER
        // layer's chunk. Without this, a layer-0 wall passing under a
        // layer-1 bridge would visibly cross the bridge's own wall at the
        // X intersection (and would peek through when the bridge fades
        // for approach). Fills are intentionally NOT clipped — see Pass 1.
        const higherPaths: Path2D[] = [];
        for (let i = 0; i < this.extraBoundariesForRender.length; i++) {
            if ((this.extraLayerForRender[i] ?? 0) <= targetLayer) continue;
            higherPaths.push(drawCRSplinePath(this.extraBoundariesForRender[i], 1, this.smoothTension));
        }
        if (higherPaths.length > 0) {
            ctx.save();
            const clipPath = new Path2D();
            clipPath.rect(0, 0, ctx.canvas.width, ctx.canvas.height);
            for (const p of higherPaths) clipPath.addPath(p);
            ctx.clip(clipPath, 'evenodd');
        }

        if (targetLayer === 0 && !this.suppressPrimary) {
            if (this.useSmoothRendering && this.smoothPath) {
                ctx.stroke(this.smoothPath);
            }
        }
        for (let i = 0; i < this.extraBoundariesForRender.length; i++) {
            if ((this.extraLayerForRender[i] ?? 0) !== targetLayer) continue;
            const strokes = this.extraStrokesForRender[i];
            if (strokes) {
                for (const line of strokes) {
                    ctx.stroke(drawCRSplineOpen(line, 1, this.smoothTension));
                }
            } else {
                const path = drawCRSplinePath(this.extraBoundariesForRender[i], 1, this.smoothTension);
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
        if (this.rampPolygons.length > 0) {
            ctx.save();
            ctx.globalCompositeOperation = 'destination-out';
            ctx.fillStyle = '#000';
            for (const ramp of this.rampPolygons) {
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
     * E17 — paint dense perpendicular dashed ticks on the road, one per
     * `GRAIN_STRIDE`-th centerline sample. Each tick spans the full road
     * width with a symmetric centre-bright gradient + dashed pattern so
     * it reads as a subtle directional anchor rather than a debug line.
     *
     * Clipped to this layer's road shape so ticks don't poke past the
     * walls. Silent no-op when centerline metadata isn't installed yet
     * (e.g. first frame of a fresh track before applyExtraRegions runs).
     */
    private drawRoadGrain(ctx: CanvasRenderingContext2D, targetLayer: number): void {
        if (this.centerlineSamples.length < 3) return;
        if (this.centerlineHalfWidth <= 0) return;

        // Build the clip path: union of every road path that belongs to
        // this layer. Without it the ticks would bleed onto transparent
        // pixels outside the road shape, which then composite onto the
        // background as faint stray lines.
        const clipPath = new Path2D();
        let hasClip = false;
        if (targetLayer === 0 && !this.suppressPrimary) {
            if (this.useSmoothRendering && this.smoothPath) {
                clipPath.addPath(this.smoothPath);
                hasClip = true;
            }
        }
        for (let i = 0; i < this.extraBoundariesForRender.length; i++) {
            if ((this.extraLayerForRender[i] ?? 0) !== targetLayer) continue;
            clipPath.addPath(drawCRSplinePath(this.extraBoundariesForRender[i], 1, this.smoothTension));
            hasClip = true;
        }
        if (!hasClip) return;

        ctx.save();
        ctx.clip(clipPath, 'evenodd');
        ctx.setLineDash(GRAIN_DASH);
        ctx.lineWidth = GRAIN_LINE_WIDTH;
        ctx.lineCap = 'butt';

        const samples = this.centerlineSamples;
        const annotations = this.centerlineAnnotations;
        const halfWidth = this.centerlineHalfWidth;
        const widths = this.centerlineWidthSeries;
        const N = samples.length;

        for (let i = 0; i < N; i += GRAIN_STRIDE) {
            if ((annotations[i]?.layer ?? 0) !== targetLayer) continue;

            // Tangent at sample i — use neighbours so curves don't get
            // a perpendicular relative to a degenerate single edge.
            const prev = samples[(i - 1 + N) % N];
            const next = samples[(i + 1) % N];
            let tx = next.x - prev.x;
            let ty = next.y - prev.y;
            const tLen = Math.hypot(tx, ty);
            if (tLen === 0) continue;
            tx /= tLen; ty /= tLen;

            const w = halfWidth * (widths[i] ?? 1);
            const nx = -ty, ny = tx;
            const p = samples[i];
            const ax = p.x + nx * w, ay = p.y + ny * w;
            const bx = p.x - nx * w, by = p.y - ny * w;

            // Center-bright symmetric gradient: 0 → CENTER_ALPHA → 0.
            const grad = ctx.createLinearGradient(ax, ay, bx, by);
            grad.addColorStop(0,   `rgba(${GRAIN_RGB},${GRAIN_EDGE_ALPHA})`);
            grad.addColorStop(0.5, `rgba(${GRAIN_RGB},${GRAIN_CENTER_ALPHA})`);
            grad.addColorStop(1,   `rgba(${GRAIN_RGB},${GRAIN_EDGE_ALPHA})`);
            ctx.strokeStyle = grad;

            ctx.beginPath();
            ctx.moveTo(ax, ay);
            ctx.lineTo(bx, by);
            ctx.stroke();
        }

        ctx.setLineDash([]);
        ctx.restore();
    }

    /**
     * E11.1 — Min distance from (x, y) to any chunk belonging to `layer`.
     * Negative when (x, y) is inside one of those chunks (depth = how far
     * past the nearest edge). +Infinity when no chunks for that layer.
     * Used by WorldRenderer to lerp per-layer alpha as the local player
     * approaches a bridge polygon from below.
     */
    public distanceToLayerChunks(x: number, y: number, layer: number): number {
        const data = this.extraLayers.get(layer);
        if (!data) return Infinity;
        let bestDist = Infinity;
        let inside = false;
        for (const ring of data.boundaries) {
            if (pointInPolygon(x, y, ring)) inside = true;
            for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
                const d = pointToSegmentDistance(x, y, ring[j][0], ring[j][1], ring[i][0], ring[i][1]);
                if (d < bestDist) bestDist = d;
            }
        }
        return inside ? -bestDist : bestDist;
    }

    getWallHit(car): WallHit {
        const carLayer = (car?.layer ?? 0) | 0;
        const extra = this.extraLayers.get(carLayer);
        const collision: LayerCollision = extra ?? (
            (carLayer === 0 && !this.suppressPrimary)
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

        if (!this.suppressPrimary) {
            if (this.useSmoothRendering && this.smoothPath) {
                // Even-odd rule keeps inner rings as holes
                ctx.fill(this.smoothPath, 'evenodd');
                ctx.stroke(this.smoothPath);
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
        const baseFill = 'rgb(60,60,60)';
        const shadowOffset = 14; // world units; reads as a clear drop at any zoom
        for (let i = 0; i < this.extraBoundariesForRender.length; i++) {
            const layer = this.extraLayerForRender[i] ?? 0;
            const path = drawCRSplinePath(this.extraBoundariesForRender[i], 1, this.smoothTension);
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
        for (let i = 0; i < this.extraBoundariesForRender.length; i++) {
            const strokes = this.extraStrokesForRender[i];
            if (strokes) {
                for (const line of strokes) {
                    ctx.stroke(drawCRSplineOpen(line, 1, this.smoothTension));
                }
            } else {
                const path = drawCRSplinePath(this.extraBoundariesForRender[i], 1, this.smoothTension);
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


    closestPointOnLine(start: Vector, end: Vector, point: Vector): Vector {
        let startToEnd = Vector.sub(end, start);
        let startToPoint = Vector.sub(point, start);

        let magnitude = startToEnd.mag();
        let startToEndNormalized = startToEnd.normalize();

        let dot = startToPoint.dot(startToEndNormalized);

        dot = constrain(dot, 0, magnitude);

        return Vector.add(start, startToEndNormalized.mult(dot));
    }

    private rebuildSmoothPath(): void {
        // Build a single cached path for all rings at scale 1 (world units)
        if (!this.boundaries || this.boundaries.length === 0) {
            this.smoothPath = null;
            return;
        }
        this.smoothPath = drawCRSplinePath(this.boundaries, 1, this.smoothTension);
    }

    // Optional public setters for runtime tuning:
    setSmoothTension(t: number): void {
        // clamp to a sensible range
        const clamped = Math.max(0, Math.min(1, t));
        if (clamped === this.smoothTension) return;
        this.smoothTension = clamped;
        this.rebuildSmoothPath();
    }

    setUseSmoothRendering(use: boolean): void {
        this.useSmoothRendering = !!use;
    }

    private computeSignedArea(points: number[][]): number {
        if (points.length < 3) return 0;

        let area = 0;
        const n = points.length;

        for (let i = 0; i < n; i++) {
            const j = (i + 1) % n;
            area += points[i][0] * points[j][1];
            area -= points[j][0] * points[i][1];
        }

        return area / 2;
    }
}

export default Track;
