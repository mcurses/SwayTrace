const DEBUG_TILE_PAINT = false;

export default class TiledCanvas {
    private static readonly TILE_MARGIN_PX = 2;
    private static readonly DRAW_BLEED_PX = 0;

    // S43.2 — sparse tile storage. A tile's backing canvas is created
    // on first paint() touch; read paths iterate allocated tiles only.
    // Before this, the constructor eagerly allocated the full grid —
    // 80+ MB per trail layer at default map size even when the car had
    // only ever touched 2–3 tiles (see findings/canvas-memory.md).
    private tiles: Map<number, HTMLCanvasElement> = new Map();
    private tileSize: number;
    private tilesX: number;
    private tilesY: number;
    private width: number;
    private height: number;
    // P127 — dirty AABB of everything ever painted, in world coords.
    // Lets the composite cull skip a layer whose trails are off-screen.
    // Never shrinks (fadeOut decays alpha in place; bounds stay valid).
    private contentBounds: { minX: number; minY: number; maxX: number; maxY: number } | null = null;
    // S44.2 — notified whenever a tile's pixels change (paint/fadeOut/
    // overlay), so the GL compositor can re-upload just that tile.
    private tilePaintListener: ((tile: HTMLCanvasElement) => void) | null = null;

    /** S44.2 — observe tile pixel changes (GL texture dirty tracking). */
    setTilePaintListener(cb: ((tile: HTMLCanvasElement) => void) | null): void {
        this.tilePaintListener = cb;
    }

    constructor(width: number, height: number, tileSize: number = 1024) {
        this.width = width;
        this.height = height;
        this.tileSize = tileSize;
        this.tilesX = Math.ceil(width / tileSize);
        this.tilesY = Math.ceil(height / tileSize);
    }

    private tileKey(tileX: number, tileY: number): number {
        return tileY * this.tilesX + tileX;
    }

    /** Allocated tile or null — never creates. */
    private tileAt(tileX: number, tileY: number): HTMLCanvasElement | null {
        return this.tiles.get(this.tileKey(tileX, tileY)) ?? null;
    }

    /** Tile for a write path — creates the backing canvas on demand. */
    private ensureTile(tileX: number, tileY: number): HTMLCanvasElement | null {
        const key = this.tileKey(tileX, tileY);
        const existing = this.tiles.get(key);
        if (existing) return existing;
        const tileW = Math.min(this.tileSize, this.width - tileX * this.tileSize);
        const tileH = Math.min(this.tileSize, this.height - tileY * this.tileSize);
        if (tileW <= 0 || tileH <= 0) return null;
        const canvas = document.createElement('canvas');
        canvas.width = tileW;
        canvas.height = tileH;
        this.tiles.set(key, canvas);
        return canvas;
    }

    /** S43.2 — visit every allocated tile with its world origin. */
    forEachAllocatedTile(cb: (tile: HTMLCanvasElement, originX: number, originY: number) => void): void {
        for (const [key, tile] of this.tiles) {
            if (tile.width === 0 || tile.height === 0) continue;
            const tileX = key % this.tilesX;
            const tileY = Math.floor(key / this.tilesX);
            cb(tile, tileX * this.tileSize, tileY * this.tileSize);
        }
    }

    /**
     * S43.1 — backing-store accounting for `dumpCanvasMemory()`.
     * `capacityTiles` is the full grid; `allocatedTiles`/`bytes` count
     * tiles that actually have a backing canvas.
     */
    getMemoryInfo(): { allocatedTiles: number; capacityTiles: number; bytes: number } {
        let allocatedTiles = 0;
        let bytes = 0;
        for (const tile of this.tiles.values()) {
            if (tile.width === 0 || tile.height === 0) continue;
            allocatedTiles++;
            bytes += tile.width * tile.height * 4;
        }
        return { allocatedTiles, capacityTiles: this.tilesX * this.tilesY, bytes };
    }

    /**
     * P127 — world-space AABB of all content ever painted, clamped to
     * the canvas extents. Null when nothing has been painted yet.
     */
    getContentBounds(): readonly [number, number, number, number] | null {
        const b = this.contentBounds;
        if (!b) return null;
        return [b.minX, b.minY, b.maxX, b.maxY];
    }

    paint(bounds: {x: number, y: number, w: number, h: number}, painter: (ctx: CanvasRenderingContext2D) => void): void {
        // P127 — grow the dirty AABB (margin matches the tile bleed).
        const m = TiledCanvas.TILE_MARGIN_PX;
        const pMinX = Math.max(0, bounds.x - m);
        const pMinY = Math.max(0, bounds.y - m);
        const pMaxX = Math.min(this.width, bounds.x + bounds.w + m);
        const pMaxY = Math.min(this.height, bounds.y + bounds.h + m);
        if (pMaxX > pMinX && pMaxY > pMinY) {
            if (!this.contentBounds) {
                this.contentBounds = { minX: pMinX, minY: pMinY, maxX: pMaxX, maxY: pMaxY };
            } else {
                const cb = this.contentBounds;
                if (pMinX < cb.minX) cb.minX = pMinX;
                if (pMinY < cb.minY) cb.minY = pMinY;
                if (pMaxX > cb.maxX) cb.maxX = pMaxX;
                if (pMaxY > cb.maxY) cb.maxY = pMaxY;
            }
        }
        // Compute tile index range overlapped by bounds, expanded by margin
        const startTileX = Math.max(0, Math.floor((bounds.x - TiledCanvas.TILE_MARGIN_PX) / this.tileSize));
        const endTileX = Math.min(this.tilesX - 1, Math.floor((bounds.x + bounds.w + TiledCanvas.TILE_MARGIN_PX) / this.tileSize));
        const startTileY = Math.max(0, Math.floor((bounds.y - TiledCanvas.TILE_MARGIN_PX) / this.tileSize));
        const endTileY = Math.min(this.tilesY - 1, Math.floor((bounds.y + bounds.h + TiledCanvas.TILE_MARGIN_PX) / this.tileSize));

        if (DEBUG_TILE_PAINT && (endTileX > startTileX || endTileY > startTileY)) {
            const now = performance.now ? performance.now() : Date.now();
            if (!((this as any)._lastTileLogMs) || now - (this as any)._lastTileLogMs > 500) {
                (this as any)._lastTileLogMs = now;
                // Keep it short to avoid spam
                console.log('[tile-paint-cross]', {
                    bounds,
                    tiles: { startTileX, endTileX, startTileY, endTileY },
                    tileSize: this.tileSize
                });
            }
        }

        for (let tileY = startTileY; tileY <= endTileY; tileY++) {
            for (let tileX = startTileX; tileX <= endTileX; tileX++) {
                const tile = this.ensureTile(tileX, tileY);
                if (!tile || tile.width === 0 || tile.height === 0) continue;

                const ctx = tile.getContext('2d');
                if (!ctx) continue;
                const tileOriginX = tileX * this.tileSize;
                const tileOriginY = tileY * this.tileSize;

                ctx.save();

                // Set world-space transform so existing world coordinates can be used unchanged
                ctx.setTransform(1, 0, 0, 1, -tileOriginX, -tileOriginY);

                painter(ctx);

                ctx.restore();
                this.tilePaintListener?.(tile);
            }
        }
    }

    drawTo(ctx: CanvasRenderingContext2D, viewX: number, viewY: number, viewW: number, viewH: number): void {
        // Find intersecting tiles and blit them to ctx at their world positions
        const startTileX = Math.max(0, Math.floor(viewX / this.tileSize));
        const endTileX = Math.min(this.tilesX - 1, Math.floor((viewX + viewW) / this.tileSize));
        const startTileY = Math.max(0, Math.floor(viewY / this.tileSize));
        const endTileY = Math.min(this.tilesY - 1, Math.floor((viewY + viewH) / this.tileSize));

        for (let tileY = startTileY; tileY <= endTileY; tileY++) {
            for (let tileX = startTileX; tileX <= endTileX; tileX++) {
                const tile = this.tileAt(tileX, tileY);
                if (!tile || tile.width === 0 || tile.height === 0) continue;

                const tileOriginX = tileX * this.tileSize;
                const tileOriginY = tileY * this.tileSize;

                // Add small overlap to hide sampling seams
                const dx = tileOriginX - TiledCanvas.DRAW_BLEED_PX;
                const dy = tileOriginY - TiledCanvas.DRAW_BLEED_PX;
                const dW = tile.width + 2 * TiledCanvas.DRAW_BLEED_PX;
                const dH = tile.height + 2 * TiledCanvas.DRAW_BLEED_PX;

                ctx.drawImage(tile, dx, dy, dW, dH);
            }
        }
    }

    public getTileSize(): number {
        return this.tileSize;
    }

    /**
     * E13.5 — Per-tile alpha fade via destination-out. Each call reduces
     * every pixel's alpha by `amount` (0..1), independent of colour.
     * Used as the trails wash so trail PAINT keeps its original colour
     * as it fades toward transparent — the wash baking grey caused
     * trails on the bridge surface (also grey) to vanish entirely,
     * producing the "hard cut at bridge boundary" the user reported.
     * Off-bridge visual is preserved: trails blend through to the road
     * grey beneath them, looking essentially the same as before.
     */
    fadeOut(amount: number): void {
        for (const tile of this.tiles.values()) {
            if (tile.width === 0 || tile.height === 0) continue;
            const ctx = tile.getContext('2d');
            if (!ctx) continue;
            ctx.save();
            ctx.globalCompositeOperation = 'destination-out';
            ctx.fillStyle = `rgba(0,0,0,${amount})`;
            ctx.fillRect(0, 0, tile.width, tile.height);
            ctx.restore();
            this.tilePaintListener?.(tile);
        }
    }

    /**
     * E22.3 — flatten the region of tiles overlapping a world-rect into a
     * single fresh canvas. Caller maps world coords inside the rect to
     * canvas-local coords by subtracting (x, y). Returns null if the
     * rect collapses to zero area.
     */
    extractRegionAsCanvas(
        x: number,
        y: number,
        w: number,
        h: number,
        into?: HTMLCanvasElement,
    ): HTMLCanvasElement | null {
        const outW = Math.max(1, Math.ceil(w));
        const outH = Math.max(1, Math.ceil(h));
        if (outW <= 0 || outH <= 0) return null;
        // E62.7 — a caller that extracts every frame passes the same
        // canvas back in. Same size: wipe it. Other size: resize it,
        // which wipes it too. Either way it starts out like a new one.
        const out = into ?? document.createElement('canvas');
        const sameSize = into !== undefined && out.width === outW && out.height === outH;
        if (!sameSize) {
            out.width = outW;
            out.height = outH;
        }
        const ctx = out.getContext('2d');
        if (!ctx) return null;
        if (sameSize) ctx.clearRect(0, 0, outW, outH);
        const startTileX = Math.max(0, Math.floor(x / this.tileSize));
        const endTileX = Math.min(this.tilesX - 1, Math.floor((x + w) / this.tileSize));
        const startTileY = Math.max(0, Math.floor(y / this.tileSize));
        const endTileY = Math.min(this.tilesY - 1, Math.floor((y + h) / this.tileSize));
        for (let tileY = startTileY; tileY <= endTileY; tileY++) {
            for (let tileX = startTileX; tileX <= endTileX; tileX++) {
                const tile = this.tileAt(tileX, tileY);
                if (!tile || tile.width === 0 || tile.height === 0) continue;
                const tileOriginX = tileX * this.tileSize;
                const tileOriginY = tileY * this.tileSize;
                ctx.drawImage(tile, tileOriginX - x, tileOriginY - y);
            }
        }
        return out;
    }

    overlayImage(imageCanvas: HTMLCanvasElement, globalAlpha: number = 1): void {
        // S43.2 — overlays onto EXISTING content only (allocated tiles).
        // With lazy tiles, an un-touched region has nothing to overlay
        // onto; allocating it for a blank overlay would defeat sparsity.
        this.forEachAllocatedTile((tile, tileOriginX, tileOriginY) => {
            const ctx = tile.getContext('2d');
            if (!ctx) return;
            const tileW = tile.width;
            const tileH = tile.height;
            ctx.save();
            ctx.globalAlpha = globalAlpha;
            ctx.drawImage(imageCanvas, tileOriginX, tileOriginY, tileW, tileH, 0, 0, tileW, tileH);
            ctx.restore();
        });
    }
}
