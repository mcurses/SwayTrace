import { Dimensions } from "../utils/Utils";
import { Checkpoint } from "../race/CheckpointGenerator";
import { presetToLayers } from "./backgroundPresets";

export interface BezierNode {
    id: string;
    x: number;
    y: number;
    type: 'corner' | 'smooth';
    handleIn?: { x: number; y: number }; // Relative vector from node position
    handleOut?: { x: number; y: number }; // Relative vector from node position
    widthScale?: number; // Multiplier for default width at this node (default 1.0)
    layer?: number; // E07.5 — track layer this node belongs to; default 0 (ground)
}

export interface FinishLine {
    a: { x: number; y: number };
    b: { x: number; y: number };
}

/**
 * A sprite stamped on the track in world coordinates. Renders ABOVE the local
 * car whenever `aboveLayer > car.layer` — used for palm canopies, bridge
 * undersides, awnings, etc. Purely visual; no collision in E07.1.
 */
export interface TrackDecoration {
    id: string;
    sprite: string;           // URL relative to the deployed assets (e.g. "decor/palm.png")
    x: number;                // world x
    y: number;                // world y
    scale?: number;           // default 1
    rotation?: number;        // radians, default 0
    aboveLayer: number;       // decoration draws over cars whose layer is strictly less
    // E19.4 — height for shadow projection. World units. Undefined ⇒
    // derived from the sprite's natural pixel height × scale at render
    // time (close-enough heuristic for unauthored decorations).
    heightHint?: number;
}

/**
 * One layer of track. The primary (layer 0) track lives in the legacy
 * `derived.bounds` field; additional regions go here. A region's `layer`
 * is what the car's `layer` matches against for collision filtering and
 * for decoration occlusion (E07.2).
 */
export interface TrackRegion {
    id: string;
    layer: number;
    boundaries: number[][][];   // editor units (multiply by EDITOR_TO_WORLD_SCALE for world)
    /**
     * Optional OPEN polylines used for stroking the visible track edges,
     * separately from the closed `boundaries` (which carry the cap edges
     * needed for fill/collision). Lets chunked ribbons stroke only their
     * real walls — caps become invisible interior seams hidden under the
     * neighbouring chunk.
     */
    strokes?: number[][][];
    surface?: 'asphalt' | 'grass' | 'sand';  // recorded for forward-compat; not yet consumed
    /** E07.4: extra background layers that render BEHIND the standard parallax when the camera is over this region's centre. */
    deepBackground?: { layers: { src: string; depth: number }[] };
    /**
     * E14.3 — true iff this chunk's polygon contains at least one
     * centerline sample of a DIFFERENT layer. Set by the chunker at
     * track-load. Lets the runtime decide "real bridge crossing vs ramp"
     * with one stable polygon-containment test instead of a per-XY
     * tangent comparison. Bundles authored before E14.3 omit this; the
     * runtime treats `undefined` as `false` (= ramp/standalone chunk).
     */
    bridgeOver?: boolean;
}

/**
 * E15 — Procedural terrain feature painted onto the per-layer canvases.
 * Visual only (no collision). A mountain is rendered as concentric rings
 * from `baseLayer` (largest, darkest) up to `peakLayer` (smallest,
 * lightest). The 2.5D composite stacks them so the silhouette feels
 * like elevation.
 *
 * E45.3 — `TerrainFeature` became a discriminated union (mountain |
 * model). Code that reads mountain-specific fields narrows on `kind`.
 */
export interface MountainFeature {
    id: string;
    kind: 'mountain';
    x: number;             // world x of peak/center
    y: number;             // world y of peak/center
    baseLayer: number;     // bottom ring layer (e.g. 1)
    peakLayer: number;     // top ring layer (e.g. 3) — must be >= baseLayer
    baseRadius: number;    // bottom ring radius in world units
    seed: number;          // determines ring wobble; same seed = same shape
    /**
     * E21.1 — vertical step between rings, in layers. Default 1 (one
     * ring per integer layer, the legacy behaviour). Increase to skip
     * intermediate rings: a [-20, 5] mountain with layerGap=5 emits
     * just 6 rings (-20, -15, -10, -5, 0, 5) instead of 26 — same
     * silhouette shape, ~4× cheaper to render + shadow.
     */
    layerGap?: number;
    /**
     * P035 — optional per-mountain color gradient. CSS hex strings
     * (e.g. "#3f5e3d"). When both are present, expandMountainRings
     * interpolates between baseColor (base ring) and peakColor (peak)
     * linearly in sRGB instead of using the procedural HSL formula.
     * Either absent → fall back to the procedural default so existing
     * tracks render unchanged.
     */
    baseColor?: string;
    peakColor?: string;
    /**
     * P042 — peak-shrink rate in [0, 1]. Each ring's radius is
     * `baseRadius * (1 - steepness * t)` where t goes 0 at the base
     * to 1 at the peak. 0 = cylinder (peak == base radius, flat top);
     * 0.75 = legacy default (peak == 25% of base, moderate cone); 1
     * = sharp cone (peak collapses to a point). Undefined falls back
     * to 0.75 so existing tracks render unchanged.
     */
    steepness?: number;
}

/**
 * E45.3 — one baked slice of an imported 3D model: closed contours in
 * normalized local units (footprint's larger dimension = 1, centered
 * at the feature origin) plus the slice's mono fill color. Hole rings
 * are wound opposite to the outer ring (GeoJSON convention from
 * d3-contour) so the nonzero fill rule carves them for free.
 */
export interface SlicedModelSlice {
    polygons: { outer: number[][]; holes?: number[][][] }[];
    /** CSS hex. Null only on empty slices (no polygons). */
    fillCss: string | null;
}

/**
 * E45.3 — a 3D model imported through the render-based slicer
 * (epic 45). Stores ONLY the baked slice polygons + colors — never
 * mesh data. Visual only (no collision), exactly like mountains.
 * Slice i renders on layer `baseLayer + i * layerGap`. Yaw/scale are
 * cheap 2D transforms applied at blob-bake time; changing them never
 * requires re-slicing the source model.
 */
export interface SlicedModelFeature {
    id: string;
    kind: 'model';
    x: number;             // world x of footprint center
    y: number;             // world y of footprint center
    /** World units per normalized local unit (≈ footprint width). */
    scale: number;
    /** Rotation in degrees around the feature center (y-down world). */
    yawDeg: number;
    baseLayer: number;
    /** Vertical step between slices, in layers. Default 1. */
    layerGap?: number;
    slices: SlicedModelSlice[];
    /** Original file name — metadata for re-import, never loaded. */
    sourceName?: string;
    /**
     * Import-dialog settings that produced `slices` (shape mirrors the
     * slicer's SliceParams). Stored so "Re-slice…" can seed the dialog.
     */
    importParams?: Record<string, unknown>;
}

export type TerrainFeature = MountainFeature | SlicedModelFeature;

/**
 * E45.3 — kind-aware clone. Mountains are flat (legacy shallow spread
 * preserved exactly); model features carry nested slice arrays that
 * must not alias between EditorState and bundles.
 */
export function cloneTerrainFeature<T extends TerrainFeature>(f: T): T {
    if (f.kind === 'model') return JSON.parse(JSON.stringify(f)) as T;
    return { ...f };
}

/**
 * P131 — decimal places kept for stored sliced-model coordinates. Slices
 * are normalized local units (footprint ≈ 1) from a 256px render, so the
 * real granularity is ~1/256 ≈ 0.004; full float64 storage (e.g.
 * `-0.09238281250000001`) carries ~17 sig digits of mostly noise. 4dp
 * (0.0001) is finer than the source — visually lossless even at the
 * largest feature scale — while ~halving the JSON byte cost.
 */
export const MODEL_COORD_DECIMALS = 4;

/**
 * P131 — deep-clone a sliced-model feature with its slice coordinates
 * rounded to `decimals` places. Applied at serialization (`toBundle`) so
 * the stored bundle is compact; the in-memory feature + live render are
 * unaffected (rounding is visually lossless). Idempotent.
 */
export function quantizeSlicedModelFeature(
    f: SlicedModelFeature,
    decimals: number = MODEL_COORD_DECIMALS,
): SlicedModelFeature {
    const factor = 10 ** decimals;
    const q = (v: number): number => Math.round(v * factor) / factor;
    const ring = (r: number[][]): number[][] => r.map(([x, y]) => [q(x), q(y)]);
    return {
        ...f,
        slices: f.slices.map((s) => ({
            ...s,
            polygons: s.polygons.map((p) => ({
                outer: ring(p.outer),
                ...(p.holes && p.holes.length > 0 ? { holes: p.holes.map(ring) } : {}),
            })),
        })),
        importParams: f.importParams ? { ...f.importParams } : undefined,
    };
}

/**
 * A polygon zone that swaps the car's layer when its centre enters.
 * - `ramp`: typically paired with a jump (story 7.4 uses launchZVelocity)
 * - `portal`: instant layer swap (tunnel mouths, etc.)
 *
 * Stored in editor units like regions; converted to world units on load.
 */
export interface LayerTransition {
    id: string;
    polygon: number[][];        // editor units [[x,y], ...] — closed implicitly
    /**
     * E18.4 — distance (in this transition's units; editor in the
     * chunker output, world after Game.ts scaling) that the ramp's
     * carve must extend past the seam on each layer's canvas to subsume
     * the chunker ribbon overlap. The visible tilted trapezoid still
     * uses `polygon` so the ramp doesn't chew into the adjacent roads.
     */
    renderExtension?: number;
    fromLayer: number;
    toLayer: number;
    kind: 'ramp' | 'portal';
    launchZVelocity?: number;   // story 7.4 — set on ramp transitions
}

/**
 * Per-seam override applied to auto-derived transitions from story 7.5.
 * Keyed by the canonical seam node id (the first node at the NEW layer
 * along the centerline). Lets the author dial a ramp launch velocity
 * without manually painting a transition polygon.
 */
/**
 * E19.1 — global directional light. `angle` in degrees [0, 360) is
 * the direction the light is shining, measured clockwise from "up"
 * (so 0 = light comes from below the screen, 90 = from the left,
 * 180 = from above, 270 = from the right). `elevation` in [0.1, 1]
 * controls shadow length: 0.1 = long horizon shadows, 1 = sun
 * directly overhead = short shadows. Values are clamped at the
 * editor layer.
 */
/**
 * E20 — one entry in a track's editable parallax-background stack.
 * `layer` (typically negative) feeds the same perspective formula
 * roads/mountains use, so background depth shares one mental model.
 * `kind` discriminates content: `'solid'` paints a full-viewport
 * colour rect; `'pattern'` tiles a sprite (png/webp/jpg) at the
 * layer's parallax factor.
 */
export interface BackgroundLayer {
    id: string;
    layer: number;
    kind: 'solid' | 'pattern';
    color?: string;          // when kind = 'solid'
    sprite?: string;         // when kind = 'pattern'
    tileScale?: number;      // when kind = 'pattern' (default 1)
    alpha?: number;          // [0, 1], default 1
    visible: boolean;
}

export interface LightVector {
    angle: number;
    elevation: number;
}

export const DEFAULT_LIGHT: LightVector = { angle: 135, elevation: 0.6 };

export interface SeamOverride {
    nodeId: string;
    /**
     * @deprecated E18 retired the portal/ramp distinction — every seam
     * is now a ramp at runtime. Field kept on the type for one release
     * so existing bundles round-trip cleanly; removed in a follow-up.
     */
    kind?: 'ramp' | 'portal';
    launchZVelocity?: number;
    /**
     * @deprecated E40.2 retires the fraction form. Use `rampLength`
     * (world units). Bundle migrator computes `rampLength = halfWidth
     * * 0.8 * rampLengthFraction` on load when only the legacy field
     * is present. Range `[0, 1]`. Removed in a follow-up release.
     */
    rampLengthFraction?: number;
    /**
     * E40.2 — full world-space length of the ramp polygon along the
     * centerline tangent. The polygon spans from `seamPoint -
     * tangent * (rampLength/2)` to `seamPoint + tangent * (rampLength/2)`.
     * E40's chunker rewrite (40.1) makes the adjacent layer's chunk
     * polygons end exactly at `seamPoint ± rampLength/2`, so the chunk
     * and ramp share seam-edge vertices. Default = `halfWidth * 0.8`
     * (= previous default `rampLengthFraction = 0.5` × seamDepthBaseline).
     */
    rampLength?: number;
}

export interface TrackBundle {
    version: number;
    id: string;
    name: string;
    mapSize: Dimensions;
    background: string;
    centerPath: BezierNode[];
    defaultWidth: number;
    widthProfile: number[]; // Per-sample width multipliers
    resampleN: number;
    applyAutoShrink: boolean;
    manualBounds?: number[][][];
    finishLine?: FinishLine;
    decorations?: TrackDecoration[];   // E07.1 — optional, legacy bundles omit
    regions?: TrackRegion[];           // E07.2 — additional track regions at other layers
    transitions?: LayerTransition[];   // E07.3 — zones that swap car.layer
    seamOverrides?: SeamOverride[];    // E07.6 — per-seam kind/launchZVelocity overrides
    deepBackground?: { layer: number; sprite: string; depth: number };  // E07.7 — slow-scroll bg when player is on this layer
    terrainFeatures?: TerrainFeature[]; // E15 — procedural mountains / hills
    // E20 — editable parallax background stack. When absent, the
    // renderer falls back to the legacy `background` preset string
    // for backward compat (auto-migrated to layers on first save).
    backgroundLayers?: BackgroundLayer[];
    // E19.1 — optional per-track light override. When absent, the
    // renderer reads the global default from localStorage.
    light?: LightVector;
    derived: {
        bounds?: number[][][];
        checkpoints?: Checkpoint[];
        timestamp?: number;
    };
    createdAt: number;
    updatedAt: number;
}

export class EditorState {
    public centerPath: BezierNode[] = [];
    public defaultWidth: number = 120;
    public widthProfile: number[] = [];
    public resampleN: number = 256;
    public applyAutoShrink: boolean = true;
    public mapSize: Dimensions = { width: 5000, height: 4000 };
    public finishLine?: FinishLine;
    public manualBounds?: number[][][];
    public derived: {
        bounds?: number[][][];
        checkpoints?: Checkpoint[];
        timestamp?: number;
    } = {};
    
    public trackId: string = '';
    public trackName: string = 'Custom Track';
    public background: string = 'starField';
    public decorations: TrackDecoration[] = [];
    public regions: TrackRegion[] = [];
    public transitions: LayerTransition[] = [];
    public seamOverrides: SeamOverride[] = [];
    public deepBackground: { layer: number; sprite: string; depth: number } | undefined;
    public terrainFeatures: TerrainFeature[] = [];
    // E20 — editable parallax background stack. Empty ⇒ legacy preset
    // fallback (see fromBundle migration).
    public backgroundLayers: BackgroundLayer[] = [];
    // E19.1 — per-track light override. Undefined ⇒ use global default.
    public light: LightVector | undefined;
    public createdAt: number = Date.now();
    public updatedAt: number = Date.now();

    constructor() {
        this.generateId();
    }

    private generateId(): void {
        this.trackId = 'custom_' + Math.random().toString(36).substr(2, 9);
    }

    /**
     * P096 — fork-on-edit semantics. When the user opens a `shared_*`
     * track in the editor and modifies it, the next persist should
     * write a NEW `custom_<uuid>` bundle so the original shared track
     * stays unchanged. Their session also drifts away from the room's
     * trackId, which makes the PlayerManager trackId filter naturally
     * drop them from peers still on the shared one — matching the
     * user's mental model of "if I modify it, it's a different track".
     */
    public forkAsCustom(): void {
        this.trackId = 'custom_' + Math.random().toString(36).substr(2, 9);
        if (!/\(edited\)/.test(this.trackName)) {
            this.trackName = `${this.trackName} (edited)`;
        }
        this.updatedAt = Date.now();
    }

    public toBundle(): TrackBundle {
        return {
            version: 1,
            id: this.trackId,
            name: this.trackName,
            mapSize: this.mapSize,
            background: this.background,
            centerPath: [...this.centerPath],
            defaultWidth: this.defaultWidth,
            widthProfile: [...this.widthProfile],
            resampleN: this.resampleN,
            applyAutoShrink: this.applyAutoShrink,
            manualBounds: this.manualBounds ? JSON.parse(JSON.stringify(this.manualBounds)) : undefined,
            finishLine: this.finishLine ? { ...this.finishLine } : undefined,
            decorations: this.decorations.length > 0 ? this.decorations.map(d => ({ ...d })) : undefined,
            regions: this.regions.length > 0
                ? this.regions.map(r => ({ ...r, boundaries: JSON.parse(JSON.stringify(r.boundaries)) }))
                : undefined,
            transitions: this.transitions.length > 0
                ? this.transitions.map(t => ({ ...t, polygon: t.polygon.map(p => [...p]) }))
                : undefined,
            seamOverrides: this.seamOverrides.length > 0
                ? this.seamOverrides.map(o => ({ ...o }))
                : undefined,
            deepBackground: this.deepBackground ? { ...this.deepBackground } : undefined,
            // P131 — quantize sliced-model slice coords to 4 decimals on
            // serialize (visually lossless vs the 256px source, ~halves
            // the bytes). Mountains clone unchanged. Retroactively shrinks
            // existing model tracks on their next save.
            terrainFeatures: this.terrainFeatures.length > 0
                ? this.terrainFeatures.map(t => t.kind === 'model'
                    ? quantizeSlicedModelFeature(t)
                    : cloneTerrainFeature(t))
                : undefined,
            backgroundLayers: this.backgroundLayers.length > 0
                ? this.backgroundLayers.map(b => ({ ...b }))
                : undefined,
            light: this.light ? { ...this.light } : undefined,
            derived: {
                bounds: this.derived.bounds ? JSON.parse(JSON.stringify(this.derived.bounds)) : undefined,
                checkpoints: this.derived.checkpoints ? [...this.derived.checkpoints] : undefined,
                timestamp: this.derived.timestamp
            },
            createdAt: this.createdAt,
            updatedAt: this.updatedAt
        };
    }

    public fromBundle(bundle: TrackBundle): void {
        this.trackId = bundle.id;
        this.trackName = bundle.name;
        this.mapSize = bundle.mapSize;
        this.background = bundle.background;
        this.centerPath = [...bundle.centerPath];
        // Ensure all nodes have widthScale + layer
        this.centerPath.forEach(node => {
            if (node.widthScale === undefined) {
                node.widthScale = 1.0;
            }
            if (node.layer === undefined) {
                node.layer = 0;
            }
        });
        this.defaultWidth = bundle.defaultWidth;
        this.widthProfile = [...bundle.widthProfile];
        this.resampleN = bundle.resampleN;
        this.applyAutoShrink = bundle.applyAutoShrink ?? true; // Default to true for backwards compatibility
        this.manualBounds = bundle.manualBounds ? JSON.parse(JSON.stringify(bundle.manualBounds)) : undefined;
        this.finishLine = bundle.finishLine ? { ...bundle.finishLine } : undefined;
        this.decorations = bundle.decorations ? bundle.decorations.map(d => ({ ...d })) : [];
        this.regions = bundle.regions
            ? bundle.regions.map(r => ({ ...r, boundaries: JSON.parse(JSON.stringify(r.boundaries)) }))
            : [];
        this.transitions = bundle.transitions
            ? bundle.transitions.map(t => ({ ...t, polygon: t.polygon.map(p => [...p]) }))
            : [];
        // E40.2 — migrate legacy `rampLengthFraction` to `rampLength`
        // (world units = full polygon length along the centerline
        // tangent). Old code defined `seamDepth = halfWidth * 0.8 *
        // fraction`, polygon length = 2 * seamDepth. To preserve old
        // visual behaviour exactly: rampLength = 2 * halfWidth * 0.8 *
        // fraction = halfWidth * 1.6 * fraction. (Default 0.5 → 0.8 ×
        // halfWidth = the new defaultRampLength.)
        const halfWidth = bundle.defaultWidth / 2;
        this.seamOverrides = bundle.seamOverrides
            ? bundle.seamOverrides.map(o => {
                const migrated = { ...o };
                if (migrated.rampLength === undefined && migrated.rampLengthFraction !== undefined) {
                    migrated.rampLength = halfWidth * 1.6 * migrated.rampLengthFraction;
                }
                // Drop the legacy field so future saves don't carry both.
                delete migrated.rampLengthFraction;
                return migrated;
            })
            : [];
        this.deepBackground = bundle.deepBackground ? { ...bundle.deepBackground } : undefined;
        this.terrainFeatures = bundle.terrainFeatures ? bundle.terrainFeatures.map(cloneTerrainFeature) : [];
        // E20 — auto-migrate legacy preset string to editable layers
        // when `backgroundLayers` is absent. Visible tracks rendered with
        // a named preset before E20 keep their look without any explicit
        // user action.
        if (bundle.backgroundLayers && bundle.backgroundLayers.length > 0) {
            this.backgroundLayers = bundle.backgroundLayers.map(b => ({ ...b }));
        } else {
            this.backgroundLayers = presetToLayers(bundle.background);
            // E20 — absorb the legacy single-sprite `deepBackground`
            // into the new layer list. The `depth` field is dropped —
            // motion is now derived purely from `layer` via the
            // perspective formula.
            if (bundle.deepBackground && bundle.deepBackground.sprite) {
                this.backgroundLayers.push({
                    id: `bg_deep_${bundle.deepBackground.layer}`,
                    layer: Math.min(-1, bundle.deepBackground.layer),
                    kind: 'pattern',
                    sprite: bundle.deepBackground.sprite,
                    tileScale: 1,
                    alpha: 1,
                    visible: true,
                });
            }
        }
        this.light = bundle.light ? { ...bundle.light } : undefined;
        this.derived = {
            bounds: bundle.derived.bounds ? JSON.parse(JSON.stringify(bundle.derived.bounds)) : undefined,
            checkpoints: bundle.derived.checkpoints ? [...bundle.derived.checkpoints] : undefined,
            timestamp: bundle.derived.timestamp
        };
        this.createdAt = bundle.createdAt;
        this.updatedAt = bundle.updatedAt;
    }

    public markDirty(): void {
        this.updatedAt = Date.now();
        this.derived.timestamp = undefined; // Invalidate derived data
    }

    public isDerivedStale(): boolean {
        return !this.derived.bounds || 
               !this.derived.timestamp || 
               this.derived.timestamp < this.updatedAt;
    }

    public clearManualBounds(): void {
        this.manualBounds = undefined;
        this.markDirty();
    }

    public setFinishLine(line: FinishLine): void {
        this.finishLine = line;
        this.markDirty();
    }

    public addDecoration(decoration: TrackDecoration): void {
        this.decorations.push({ ...decoration });
        this.markDirty();
    }

    public removeDecoration(id: string): void {
        this.decorations = this.decorations.filter(d => d.id !== id);
        this.markDirty();
    }

    public clearDecorations(): void {
        if (this.decorations.length === 0) return;
        this.decorations = [];
        this.markDirty();
    }

    // E20 — Background layer CRUD.
    public addBackgroundLayer(layer: BackgroundLayer): void {
        this.backgroundLayers.push({ ...layer });
        this.markDirty();
    }
    public removeBackgroundLayer(id: string): void {
        const before = this.backgroundLayers.length;
        this.backgroundLayers = this.backgroundLayers.filter(b => b.id !== id);
        if (this.backgroundLayers.length !== before) this.markDirty();
    }
    public updateBackgroundLayer(id: string, patch: Partial<BackgroundLayer>): void {
        const target = this.backgroundLayers.find(b => b.id === id);
        if (!target) return;
        Object.assign(target, patch);
        this.markDirty();
    }
    public reorderBackgroundLayer(id: string, toIndex: number): void {
        const from = this.backgroundLayers.findIndex(b => b.id === id);
        if (from === -1) return;
        const clamped = Math.max(0, Math.min(this.backgroundLayers.length - 1, toIndex));
        if (clamped === from) return;
        const [moved] = this.backgroundLayers.splice(from, 1);
        this.backgroundLayers.splice(clamped, 0, moved);
        this.markDirty();
    }

    public addTerrainFeature(feature: TerrainFeature): void {
        this.terrainFeatures.push(cloneTerrainFeature(feature));
        this.markDirty();
    }

    public removeTerrainFeature(id: string): void {
        const before = this.terrainFeatures.length;
        this.terrainFeatures = this.terrainFeatures.filter(t => t.id !== id);
        if (this.terrainFeatures.length !== before) this.markDirty();
    }

    public clearTerrainFeatures(): void {
        if (this.terrainFeatures.length === 0) return;
        this.terrainFeatures = [];
        this.markDirty();
    }

    public setTrackName(name: string): void {
        const trimmed = (name ?? '').toString().trim().slice(0, 60); // cap length
        if (trimmed.length === 0) return; // ignore empty
        this.trackName = trimmed;
        this.markDirty();
    }

    public addNode(node: BezierNode): void {
        // Ensure widthScale is set
        if (node.widthScale === undefined) {
            node.widthScale = 1.0;
        }
        if (node.layer === undefined) {
            node.layer = 0;
        }
        this.centerPath.push(node);
        this.markDirty();
    }

    public setNodeLayer(nodeId: string, layer: number): void {
        const node = this.centerPath.find(n => n.id === nodeId);
        if (node) {
            node.layer = layer;
            this.markDirty();
        }
    }

    public setNodesLayer(nodeIds: string[], layer: number): void {
        const set = new Set(nodeIds);
        let changed = false;
        for (const node of this.centerPath) {
            if (set.has(node.id)) {
                node.layer = layer;
                changed = true;
            }
        }
        if (changed) this.markDirty();
    }

    public setSeamOverride(
        nodeId: string,
        patch: { kind?: 'ramp' | 'portal'; launchZVelocity?: number; rampLengthFraction?: number; rampLength?: number },
    ): void {
        const existing = this.seamOverrides.find(o => o.nodeId === nodeId);
        if (existing) {
            if (patch.kind !== undefined) existing.kind = patch.kind;
            if (patch.launchZVelocity !== undefined) existing.launchZVelocity = patch.launchZVelocity;
            if (patch.rampLengthFraction !== undefined) existing.rampLengthFraction = patch.rampLengthFraction;
            if (patch.rampLength !== undefined) existing.rampLength = patch.rampLength;
        } else {
            this.seamOverrides.push({ nodeId, ...patch });
        }
        this.markDirty();
    }

    public getSeamOverride(nodeId: string): SeamOverride | undefined {
        return this.seamOverrides.find(o => o.nodeId === nodeId);
    }

    public isSeamNode(nodeId: string): boolean {
        const idx = this.centerPath.findIndex(n => n.id === nodeId);
        if (idx < 0) return false;
        const prevIdx = (idx - 1 + this.centerPath.length) % this.centerPath.length;
        const cur = this.centerPath[idx].layer ?? 0;
        const prev = this.centerPath[prevIdx].layer ?? 0;
        return cur !== prev;
    }

    public removeNode(nodeId: string): void {
        this.centerPath = this.centerPath.filter(n => n.id !== nodeId);
        this.markDirty();
    }

    public updateNode(nodeId: string, updates: Partial<BezierNode>): void {
        const node = this.centerPath.find(n => n.id === nodeId);
        if (node) {
            Object.assign(node, updates);
            this.markDirty();
        }
    }

    // Helper methods for BezierNode
    public static isSmooth(node: BezierNode): boolean {
        return node.type === 'smooth';
    }

    public static hasHandles(node: BezierNode): boolean {
        return !!(node.handleIn || node.handleOut);
    }

    public static cloneNode(node: BezierNode): BezierNode {
        return {
            id: node.id,
            x: node.x,
            y: node.y,
            type: node.type,
            handleIn: node.handleIn ? { x: node.handleIn.x, y: node.handleIn.y } : undefined,
            handleOut: node.handleOut ? { x: node.handleOut.x, y: node.handleOut.y } : undefined,
            widthScale: node.widthScale ?? 1.0
        };
    }

    public setDerivedBounds(bounds: number[][][], checkpoints: Checkpoint[]): void {
        this.derived.bounds = bounds;
        this.derived.checkpoints = checkpoints;
        this.derived.timestamp = Date.now();
    }

    public normalizeToMap(padding: number = 200): void {
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        let hasContent = false;

        // Compute bbox from centerPath if present
        if (this.centerPath.length > 0) {
            for (const node of this.centerPath) {
                minX = Math.min(minX, node.x);
                minY = Math.min(minY, node.y);
                maxX = Math.max(maxX, node.x);
                maxY = Math.max(maxY, node.y);
            }
            hasContent = true;
        } else if (this.manualBounds && this.manualBounds.length > 0) {
            // Fallback to manualBounds if centerPath is empty
            for (const ring of this.manualBounds) {
                for (const point of ring) {
                    minX = Math.min(minX, point[0]);
                    minY = Math.min(minY, point[1]);
                    maxX = Math.max(maxX, point[0]);
                    maxY = Math.max(maxY, point[1]);
                }
            }
            hasContent = true;
        }

        // If no content, keep current mapSize and return
        if (!hasContent) {
            return;
        }

        // Compute translation to move content into positive space with padding
        const dx = padding - minX;
        const dy = padding - minY;

        // Translate all editable content
        for (const node of this.centerPath) {
            node.x += dx;
            node.y += dy;
            // handleIn/handleOut are relative vectors, so they don't change
        }

        if (this.finishLine) {
            this.finishLine.a.x += dx;
            this.finishLine.a.y += dy;
            this.finishLine.b.x += dx;
            this.finishLine.b.y += dy;
        }

        if (this.manualBounds) {
            for (const ring of this.manualBounds) {
                for (const point of ring) {
                    point[0] += dx;
                    point[1] += dy;
                }
            }
        }

        // Set new map size
        this.mapSize = {
            width: (maxX - minX) + padding * 2,
            height: (maxY - minY) + padding * 2
        };

        this.markDirty();
    }
}
