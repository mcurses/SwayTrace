import Camera from "../components/Camera/Camera";

export interface DeepBackgroundConfig {
    layer: number;
    sprite: string;
    depth: number;   // 0 = camera-locked, 1 = scrolls with camera. Smaller = feels deeper.
}

/**
 * E07.7: when the local car is on the configured layer, this draws a
 * slow-scrolling sprite BEFORE the standard background — making
 * chasms / overpasses feel like there's real depth below them.
 *
 * MVP: single sprite, single layer. Per-region granularity and
 * multi-layer parallax stacks are deferred to a follow-up patch.
 */
export class DeepBackgroundRenderer {
    private readonly cache = new Map<string, HTMLImageElement>();
    private readonly loading = new Set<string>();

    preload(config: DeepBackgroundConfig | undefined): void {
        if (!config) return;
        if (this.cache.has(config.sprite) || this.loading.has(config.sprite)) return;
        this.loading.add(config.sprite);
        const img = new Image();
        img.onload = () => {
            this.cache.set(config.sprite, img);
            this.loading.delete(config.sprite);
        };
        img.onerror = () => {
            this.loading.delete(config.sprite);
            console.warn(`DeepBackgroundRenderer: failed to load ${config.sprite}`);
        };
        img.src = config.sprite;
    }

    /**
     * Draw the deep background if the player is currently on the configured
     * layer. Called BEFORE the standard background pass. Coordinate space at
     * call time is world-scaled with the camera translate already applied
     * (matching WorldRenderer.drawFrame).
     */
    draw(
        ctx: CanvasRenderingContext2D,
        camera: Camera,
        canvasW: number,
        canvasH: number,
        worldScale: number,
        config: DeepBackgroundConfig | undefined,
        playerLayer: number,
    ): void {
        if (!config) return;
        if (playerLayer !== config.layer) return;
        const img = this.cache.get(config.sprite);
        if (!img || !img.complete || img.naturalWidth === 0) {
            this.preload(config);
            return;
        }

        const viewW = canvasW / worldScale;
        const viewH = canvasH / worldScale;
        // World-space top-left of the visible area = camera position (negated).
        const camX = -camera.position.x;
        const camY = -camera.position.y;

        // Parallax offset: the sprite shifts with camera but only at fraction `depth`.
        const offsetX = camX * config.depth;
        const offsetY = camY * config.depth;

        // Tile the sprite to fill the view. Sprite scales 1:1 with world units.
        const w = img.naturalWidth;
        const h = img.naturalHeight;
        const startX = Math.floor((camX - offsetX) / w) * w + offsetX;
        const startY = Math.floor((camY - offsetY) / h) * h + offsetY;

        for (let x = startX; x < camX + viewW; x += w) {
            for (let y = startY; y < camY + viewH; y += h) {
                ctx.drawImage(img, x, y);
            }
        }
    }
}
