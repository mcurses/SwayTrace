/**
 * S44.1 — pure transform math for the GL compositor.
 *
 * Reproduces CompositeRenderer's per-layer Canvas2D transform exactly:
 *
 *   ctx.setTransform(k, 0, 0, k, cx - px*k, cy - py*k)
 *   → screen = (world - pivot) * k + canvasCenter,  k = worldScale * factor
 *
 * so a texture covering world rect R drawn as a GL quad lands on the
 * same pixels Canvas2D's drawImage(R) would cover.
 */

export interface LayerCamera {
    worldScale: number;
    /** Per-layer parallax factor (CompositeRenderer.factorForLayer). */
    factor: number;
    pivotX: number;
    pivotY: number;
    canvasCenterX: number;
    canvasCenterY: number;
}

export interface ScreenRect {
    x: number;
    y: number;
    w: number;
    h: number;
}

export function worldPointToScreen(wx: number, wy: number, cam: LayerCamera): { x: number; y: number } {
    const k = cam.worldScale * cam.factor;
    return {
        x: (wx - cam.pivotX) * k + cam.canvasCenterX,
        y: (wy - cam.pivotY) * k + cam.canvasCenterY,
    };
}

export function worldRectToScreenRect(
    rect: { x: number; y: number; w: number; h: number },
    cam: LayerCamera,
): ScreenRect {
    const k = cam.worldScale * cam.factor;
    const tl = worldPointToScreen(rect.x, rect.y, cam);
    return { x: tl.x, y: tl.y, w: rect.w * k, h: rect.h * k };
}

/**
 * Two-triangle quad (6 vertices × [clipX, clipY, u, v]) for a screen
 * rect on a canvas of the given size. Y flips: screen-down → clip-up.
 * Vertex order: TL, BL, TR, TR, BL, BR.
 */
export function screenRectToClipQuad(rect: ScreenRect, canvasW: number, canvasH: number): Float32Array {
    const x0 = (rect.x / canvasW) * 2 - 1;
    const y0 = 1 - (rect.y / canvasH) * 2;
    const x1 = ((rect.x + rect.w) / canvasW) * 2 - 1;
    const y1 = 1 - ((rect.y + rect.h) / canvasH) * 2;
    // (u, v) = (0, 0) at the rect's top-left, (1, 1) at bottom-right.
    return new Float32Array([
        x0, y0, 0, 0,
        x0, y1, 0, 1,
        x1, y0, 1, 0,
        x1, y0, 1, 0,
        x0, y1, 0, 1,
        x1, y1, 1, 1,
    ]);
}
