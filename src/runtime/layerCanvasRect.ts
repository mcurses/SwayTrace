/**
 * S43.3 — compute the backing-store rect for a per-layer track canvas
 * from the layer's content AABB (P127's `getLayerChunkAABB`, already
 * padded) instead of allocating the full map. Conservative: anything
 * degenerate, inverted, or fully outside the map falls back to the
 * full-map allocation the renderer has always assumed.
 */

export interface LayerCanvasRect {
    x: number;
    y: number;
    w: number;
    h: number;
}

export function computeLayerCanvasRect(
    aabb: readonly [number, number, number, number] | null,
    mapSize: { width: number; height: number },
): LayerCanvasRect {
    const full: LayerCanvasRect = { x: 0, y: 0, w: mapSize.width, h: mapSize.height };
    if (!aabb) return full;
    const x = Math.max(0, Math.floor(aabb[0]));
    const y = Math.max(0, Math.floor(aabb[1]));
    const maxX = Math.min(mapSize.width, Math.ceil(aabb[2]));
    const maxY = Math.min(mapSize.height, Math.ceil(aabb[3]));
    const w = maxX - x;
    const h = maxY - y;
    if (w <= 0 || h <= 0) return full;
    return { x, y, w, h };
}
