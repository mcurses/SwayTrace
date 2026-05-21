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
