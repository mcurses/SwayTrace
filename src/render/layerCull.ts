/**
 * P127 — whole-layer viewport culling for compositeTrack.
 *
 * Pure decision logic: given the camera's visible world rect at a
 * layer's parallax factor and the layer's content extents (all from
 * caches — nothing here walks geometry), decide whether the entire
 * per-layer composite pass can be skipped.
 *
 * Conservative by construction: any content source that is present
 * but unbounded (no AABB available) makes the layer visible. A false
 * "visible" costs one redundant layer pass; a false "culled" is a
 * visual bug.
 */

export type AABB = readonly [minX: number, minY: number, maxX: number, maxY: number];

export function visibleWorldRect(
    pivotX: number, pivotY: number,
    canvasW: number, canvasH: number,
    k: number,
): AABB {
    const halfW = canvasW / (2 * k);
    const halfH = canvasH / (2 * k);
    return [pivotX - halfW, pivotY - halfH, pivotX + halfW, pivotY + halfH];
}

export function aabbIntersects(a: AABB, b: AABB): boolean {
    return a[0] <= b[2] && a[2] >= b[0] && a[1] <= b[3] && a[3] >= b[1];
}

export interface LampInput {
    x: number;
    y: number;
    /** Physics bulb height (drives day-shadow projection length). */
    bulbHeight: number;
    roadLayer: number;
    /** Lit-cone radius — bounds the night lighting-canvas spill. */
    radius: number;
}

export interface LayerCullInput {
    /** The layer whose pass is being considered. */
    layer: number;
    /** Visible world rect at THIS layer's factor. */
    view: AABB;
    /** Visible world rect at the LOW layer's factor for a ramp ending
     *  at this layer. Ramps draw with mixed parallax; the low factor
     *  yields the larger (conservative) rect. */
    viewForRamp: (loLayer: number) => AABB;
    /** Cached chunk AABB for this layer's road/terrain regions. */
    chunkAABB: AABB | null;
    /** Cached mountain blobs at this layer (only .aabb is read). */
    blobs: readonly { aabb: AABB }[];
    /** Ramp transitions painted during this layer's pass (hi === L). */
    ramps: readonly { loLayer: number; aabb: AABB }[];
    /** ALL street lamps; filtered by layer inside. */
    lamps: readonly LampInput[];
    /** Whether the night lit-canvas overlay would draw for this layer. */
    nightOverlayActive: boolean;
    /** Trail TiledCanvas content bounds (null = no trail content). */
    trailBounds: AABB | null;
    /** ALL collectibles; filtered by layer inside. */
    collectibles: readonly { x: number; y: number; layer: number }[];
    /** Sun elevation — scales the day lamp-shadow reach. Null = no
     *  directional light → no lamp shadows. */
    lightElevation: number | null;
    /** Extra height per layer for lamp mast shadow projection. */
    heightPerLayer: number;
}

/** Visual lamp sprite extent: post 60 + arm 25 + glow 60, padded. */
const LAMP_SPRITE_PAD = 160;
/** Collectible orb draw radius pad. */
const COLLECTIBLE_PAD = 60;

function lampShadowReach(lamp: LampInput, elevation: number | null, heightPerLayer: number): number {
    if (elevation === null) return 0;
    const e = Math.max(0.1, Math.min(1, elevation));
    const bulbZ = lamp.bulbHeight + (lamp.roadLayer + 1) * heightPerLayer;
    // |sx|, |sy| ≤ 1/e each → offset magnitude ≤ √2 · bulbZ / e.
    return Math.SQRT2 * bulbZ / e;
}

function pointPadVisible(view: AABB, x: number, y: number, pad: number): boolean {
    return x + pad >= view[0] && x - pad <= view[2] && y + pad >= view[1] && y - pad <= view[3];
}

/**
 * True when ANY content of the layer can reach the viewport — i.e. the
 * layer pass must run. False = the whole pass is safely skippable.
 */
export function layerHasVisibleContent(input: LayerCullInput): boolean {
    const { view, layer } = input;
    if (input.chunkAABB && aabbIntersects(input.chunkAABB, view)) return true;
    for (const blob of input.blobs) {
        if (aabbIntersects(blob.aabb, view)) return true;
    }
    for (const r of input.ramps) {
        if (aabbIntersects(r.aabb, input.viewForRamp(r.loLayer))) return true;
    }
    for (const lamp of input.lamps) {
        if (lamp.roadLayer + 1 === layer) {
            const pad = LAMP_SPRITE_PAD + lampShadowReach(lamp, input.lightElevation, input.heightPerLayer);
            if (pointPadVisible(view, lamp.x, lamp.y, pad)) return true;
        }
        if (input.nightOverlayActive
            && pointPadVisible(view, lamp.x, lamp.y, lamp.radius)) return true;
    }
    if (input.trailBounds && aabbIntersects(input.trailBounds, view)) return true;
    for (const orb of input.collectibles) {
        if (orb.layer !== layer) continue;
        if (pointPadVisible(view, orb.x, orb.y, COLLECTIBLE_PAD)) return true;
    }
    return false;
}

/** AABB of a polygon ring ([x, y][]). Null for an empty ring. */
export function ringAABB(ring: readonly (readonly number[])[]): AABB | null {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const p of ring) {
        if (p[0] < minX) minX = p[0];
        if (p[0] > maxX) maxX = p[0];
        if (p[1] < minY) minY = p[1];
        if (p[1] > maxY) maxY = p[1];
    }
    if (!Number.isFinite(minX)) return null;
    return [minX, minY, maxX, maxY];
}
