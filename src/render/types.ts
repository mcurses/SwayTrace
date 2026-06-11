export type ViewRect = { x: number; y: number; w: number; h: number };

/**
 * S43.3 — a per-layer pre-rendered road surface. The canvas is sized
 * to the layer's content AABB, not the full map; `originX/originY` is
 * the world position of the canvas's top-left corner. Full-map layers
 * have origin (0, 0).
 */
export type LayerSurface = {
    canvas: HTMLCanvasElement;
    originX: number;
    originY: number;
};

export type CanvasDeps = { 
    main: CanvasRenderingContext2D; 
    track: CanvasRenderingContext2D; 
    miniMap: CanvasRenderingContext2D; 
};
