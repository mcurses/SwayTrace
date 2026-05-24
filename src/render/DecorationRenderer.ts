import Camera from "../components/Camera/Camera";
import { TrackDecoration } from "../editor/EditorState";

/**
 * Draws sprite decorations (palm canopies, bridge undersides, awnings, ...)
 * positioned in world space. A decoration's `aboveLayer` controls when it
 * occludes the local car: if `aboveLayer > car.layer`, the decoration draws
 * AFTER cars, otherwise BEFORE (i.e. on the ground).
 *
 * E07.1 ships with a static set of decorations from the active TrackBundle.
 * E07.2+ uses the same renderer with real per-car layer values.
 */
export class DecorationRenderer {
    private readonly cache = new Map<string, HTMLImageElement>();
    private readonly loading = new Set<string>();
    // E18.6 — black-silhouette copy of each loaded sprite, built once
    // at load time. The per-frame shadow pass used to set
    // `ctx.filter = 'brightness(0)'` which forces Canvas2D onto a slow
    // software path on most browsers (a real GPU hit even when the JS
    // call returns fast — visible as fan spin / "high energy" reads
    // even when perfFrame total is under-budget). Caching the silhouette
    // is byte-equivalent because brightness(0) is deterministic: every
    // RGB channel → 0, alpha preserved. Draw the cached canvas with
    // multiply + alpha and the result is pixel-identical to the old
    // filter path.
    private readonly silhouetteCache = new Map<string, HTMLCanvasElement>();

    /**
     * Pre-load images for a list of decorations. Returns a promise that
     * resolves when every sprite has either loaded or failed.
     */
    async preload(decorations: TrackDecoration[]): Promise<void> {
        const unique = Array.from(new Set(decorations.map(d => d.sprite)));
        await Promise.all(unique.map(src => this.ensureLoaded(src)));
    }

    /**
     * Draw decorations whose `aboveLayer > playerLayer`. Called by
     * WorldRenderer AFTER cars + particles so they occlude the player.
     */
    drawAbove(
        ctx: CanvasRenderingContext2D,
        camera: Camera,
        decorations: TrackDecoration[],
        playerLayer: number,
    ): void {
        for (const d of decorations) {
            if (d.aboveLayer > playerLayer) {
                this.drawOne(ctx, camera, d);
            }
        }
    }

    /**
     * Draw decorations whose `aboveLayer <= playerLayer`. Called by
     * WorldRenderer BEFORE cars (drawn on the ground beneath the player).
     */
    drawBelow(
        ctx: CanvasRenderingContext2D,
        camera: Camera,
        decorations: TrackDecoration[],
        playerLayer: number,
    ): void {
        for (const d of decorations) {
            if (d.aboveLayer <= playerLayer) {
                this.drawOne(ctx, camera, d);
            }
        }
    }

    /**
     * E19.4 — paint shadow silhouettes for the given decorations,
     * offset by the resolved light direction × height / elevation.
     * Skips entries with `heightHint === 0` (flat ground decorations).
     * Use multiply-composite so shadows darken the ground without
     * stamping solid black.
     */
    drawShadows(
        ctx: CanvasRenderingContext2D,
        decorations: TrackDecoration[],
        light: { angle: number; elevation: number },
        viewport?: { camX: number; camY: number; halfW: number; halfH: number },
    ): void {
        if (decorations.length === 0) return;
        const lightAngle = light.angle * Math.PI / 180;
        const lightElevation = Math.max(0.1, Math.min(1, light.elevation));
        const sx = Math.sin(lightAngle) / lightElevation;
        const sy = -Math.cos(lightAngle) / lightElevation;
        // E19.5 — visible-rect bounds for culling. Generous padding
        // (200 world units) so shadows of large sprites near the edge
        // don't pop in/out.
        const cullPad = 200;
        const inView = viewport
            ? (x: number, y: number) =>
                Math.abs(x - viewport.camX) <= viewport.halfW + cullPad
                && Math.abs(y - viewport.camY) <= viewport.halfH + cullPad
            : () => true;
        ctx.save();
        ctx.globalCompositeOperation = 'multiply';
        ctx.globalAlpha = 0.32;
        // No per-frame filter: we drawImage the pre-baked silhouette
        // canvas (see ensureSilhouette). Pixel-identical to the old
        // brightness(0) filter path but skips Chrome's slow filter
        // software pass entirely.
        for (const d of decorations) {
            if (!inView(d.x, d.y)) continue;
            const img = this.cache.get(d.sprite);
            if (!img || !img.complete || img.naturalWidth === 0) continue;
            const silhouette = this.ensureSilhouette(d.sprite, img);
            if (!silhouette) continue;
            const scale = d.scale ?? 1;
            const rotation = d.rotation ?? 0;
            const naturalH = img.naturalHeight;
            const h = d.heightHint !== undefined ? d.heightHint : (naturalH * scale * 0.5);
            if (h <= 0) continue;
            ctx.save();
            ctx.translate(d.x + sx * h, d.y + sy * h);
            if (rotation !== 0) ctx.rotate(rotation);
            if (scale !== 1) ctx.scale(scale, scale);
            ctx.drawImage(silhouette, -img.naturalWidth / 2, -naturalH / 2);
            ctx.restore();
        }
        ctx.restore();
    }

    /**
     * E18.6 — lazily build the black-silhouette canvas for a sprite.
     * Returns null if the sprite hasn't finished loading yet (caller
     * skips that decoration this frame; the silhouette appears next
     * frame once the cache hit succeeds).
     */
    private ensureSilhouette(src: string, img: HTMLImageElement): HTMLCanvasElement | null {
        const cached = this.silhouetteCache.get(src);
        if (cached) return cached;
        if (!img.complete || img.naturalWidth === 0) return null;
        const canvas = document.createElement('canvas');
        canvas.width = img.naturalWidth;
        canvas.height = img.naturalHeight;
        const sctx = canvas.getContext('2d');
        if (!sctx) return null;
        // brightness(0) → RGB=0 with alpha preserved. Applied ONCE here;
        // every future shadow draw is a plain drawImage of the cache.
        sctx.filter = 'brightness(0)';
        sctx.drawImage(img, 0, 0);
        sctx.filter = 'none';
        this.silhouetteCache.set(src, canvas);
        return canvas;
    }

    private drawOne(ctx: CanvasRenderingContext2D, camera: Camera, d: TrackDecoration): void {
        const img = this.cache.get(d.sprite);
        const scale = d.scale ?? 1;
        const rotation = d.rotation ?? 0;

        // Translate from world to camera space and apply camera transform via context save.
        // Camera.position is already applied as a context translate by the caller.
        ctx.save();
        ctx.translate(d.x, d.y);
        if (rotation !== 0) ctx.rotate(rotation);
        if (scale !== 1) ctx.scale(scale, scale);

        if (img && img.complete && img.naturalWidth > 0) {
            const w = img.naturalWidth;
            const h = img.naturalHeight;
            ctx.drawImage(img, -w / 2, -h / 2);
        } else {
            // Fallback placeholder while loading or after a load failure.
            ctx.fillStyle = '#3f9a36';
            ctx.globalAlpha = 0.6;
            ctx.beginPath();
            ctx.arc(0, 0, 48, 0, Math.PI * 2);
            ctx.fill();
            ctx.globalAlpha = 1;
            // Kick off lazy load if it hasn't started.
            this.ensureLoaded(d.sprite);
        }

        ctx.restore();
    }

    private ensureLoaded(src: string): Promise<void> {
        if (this.cache.has(src) || this.loading.has(src)) {
            return Promise.resolve();
        }
        this.loading.add(src);

        return new Promise<void>((resolve) => {
            const img = new Image();
            img.onload = () => {
                this.cache.set(src, img);
                this.loading.delete(src);
                resolve();
            };
            img.onerror = () => {
                this.loading.delete(src);
                console.warn(`DecorationRenderer: failed to load sprite ${src}`);
                resolve();
            };
            img.src = src;
        });
    }
}
