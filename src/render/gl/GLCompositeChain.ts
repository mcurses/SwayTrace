/**
 * S44.2 — the per-frame orchestration layer between compositeTrack and
 * GLCompositor.
 *
 * Two kinds of draws flow through the chain, in strict z-order:
 *
 *  - DIRECT quads: sources that already exist as standalone canvases
 *    (layer surfaces, trail tiles, shadow masks). These go straight to
 *    GL with the matching blend mode.
 *
 *  - SCRATCH content: vector passes (ramps, mountains, lamp posts,
 *    collectibles) keep their existing Canvas2D rasterization code but
 *    draw into a shared viewport-sized scratch canvas. When the next
 *    draw needs a different blend context (or the frame ends), the
 *    scratch flushes as ONE quad with the tagged blend mode and
 *    clears.
 *
 * Correctness: `source-over` and `lighter` are associative, so
 * batching consecutive draws into a transparent scratch and
 * compositing once is exact. For `multiply` the scratch accumulates a
 * MASK (2D multiply onto transparent ≡ source per Porter–Duff), and
 * the single GL multiply quad applies it against the real composed
 * destination — also exact. What is NOT allowed is mixing blend modes
 * inside one scratch batch; `scratchCtx(blend)` auto-flushes when the
 * tag changes.
 */

import { GLCompositor, GLBlendMode, GLUploadKind } from './GLCompositor';
import type { ScreenRect } from './compositorMath';

export class GLCompositeChain {
    private compositor: GLCompositor;
    private scratch: HTMLCanvasElement | null = null;
    private scratch2d: CanvasRenderingContext2D | null = null;
    private scratchBlend: GLBlendMode = 'source-over';
    private scratchUsed = false;
    private active = false;
    private frameW = 0;
    private frameH = 0;

    constructor(compositor?: GLCompositor) {
        this.compositor = compositor ?? new GLCompositor();
    }

    isSupported(): boolean {
        return this.compositor.isSupported();
    }

    /** Permanent failure (no WebGL2 / shader fail / repeated loss). */
    isPermanentlyUnusable(): boolean {
        return this.compositor.isPermanentlyUnusable();
    }

    getTextureUploadsThisFrame(): number {
        return this.compositor.getTextureUploadsThisFrame();
    }

    /** E62.7 — bytes uploaded since begin(), by kind (live object, do not keep). */
    getUploadBytesThisFrame(): Readonly<Record<GLUploadKind, number>> {
        return this.compositor.getUploadBytesThisFrame();
    }

    markDirty(source: TexImageSource): void {
        this.compositor.markDirty(source);
    }

    clearTextureCache(): void {
        this.compositor.clearTextureCache();
    }

    /** Begin a frame. False = GL unusable; caller renders via 2D. */
    begin(width: number, height: number): boolean {
        if (!this.compositor.begin(width, height)) return false;
        this.frameW = width;
        this.frameH = height;
        if (!this.scratch || this.scratch.width !== width || this.scratch.height !== height) {
            this.scratch = document.createElement('canvas');
            this.scratch.width = width;
            this.scratch.height = height;
            this.scratch2d = this.scratch.getContext('2d');
        }
        if (this.scratch2d) {
            this.scratch2d.setTransform(1, 0, 0, 1, 0, 0);
            this.scratch2d.globalAlpha = 1;
            this.scratch2d.globalCompositeOperation = 'source-over';
            this.scratch2d.clearRect(0, 0, width, height);
        }
        this.scratchUsed = false;
        this.scratchBlend = 'source-over';
        this.active = true;
        return true;
    }

    isActive(): boolean {
        return this.active;
    }

    /**
     * 2D context for a vector pass, tagged with the blend mode the
     * accumulated content must composite with. Switching tags flushes
     * the previous batch. Callers manage transforms/alpha exactly as
     * they would on the main ctx.
     */
    scratchCtx(blend: GLBlendMode = 'source-over'): CanvasRenderingContext2D | null {
        if (!this.active || !this.scratch2d) return null;
        if (this.scratchUsed && this.scratchBlend !== blend) this.flushScratch();
        this.scratchBlend = blend;
        this.scratchUsed = true;
        return this.scratch2d;
    }

    /** Upload + draw the scratch batch as one quad, then clear it. */
    flushScratch(): void {
        if (!this.active || !this.scratchUsed || !this.scratch || !this.scratch2d) return;
        this.compositor.markDirty(this.scratch);
        this.compositor.drawTexture(
            this.scratch,
            { x: 0, y: 0, w: this.frameW, h: this.frameH },
            1,
            this.scratchBlend,
            'scratch',
        );
        const t = this.scratch2d;
        const prevA = t.globalAlpha;
        const prevOp = t.globalCompositeOperation;
        t.setTransform(1, 0, 0, 1, 0, 0);
        t.globalAlpha = 1;
        t.globalCompositeOperation = 'source-over';
        t.clearRect(0, 0, this.frameW, this.frameH);
        t.globalAlpha = prevA;
        t.globalCompositeOperation = prevOp;
        this.scratchUsed = false;
        this.scratchBlend = 'source-over';
    }

    /** Direct textured quad — flushes any pending scratch first. */
    drawCanvas(source: HTMLCanvasElement, rect: ScreenRect, alpha: number, blend: GLBlendMode = 'source-over', kind: GLUploadKind = 'other'): void {
        if (!this.active) return;
        this.flushScratch();
        this.compositor.drawTexture(source, rect, alpha, blend, kind);
    }

    /** Direct solid quad — flushes any pending scratch first. */
    drawSolid(r: number, g: number, b: number, alpha: number, blend: GLBlendMode): void {
        if (!this.active) return;
        this.flushScratch();
        this.compositor.drawSolid(r, g, b, alpha, blend);
    }

    /**
     * S44.3 — night lit overlay. Flushes pending scratch (content
     * UNDER the lit pass), then opens the overlay framebuffer. The
     * caller draws the static lit texture + carve fans, then
     * `litOverlayEnd(nightStrength)` composites it with `screen`.
     */
    litOverlayBegin(): boolean {
        if (!this.active) return false;
        this.flushScratch();
        return this.compositor.beginOverlay();
    }

    litOverlayDrawLit(litCanvas: HTMLCanvasElement, rect: ScreenRect): void {
        if (!this.active) return;
        this.compositor.drawTexture(litCanvas, rect, 1, 'source-over', 'lighting');
    }

    litOverlayCarve(points: readonly (readonly [number, number])[], alpha: number): void {
        if (!this.active) return;
        this.compositor.carveTriangleFan(points, alpha);
    }

    litOverlayEnd(nightStrength: number): void {
        if (!this.active) return;
        this.compositor.endOverlay();
        this.compositor.drawOverlay(nightStrength, 'screen');
    }

    /** Finish: flush remaining scratch, return the GL output canvas. */
    end(): HTMLCanvasElement | null {
        if (!this.active) return null;
        this.flushScratch();
        this.active = false;
        return this.compositor.end();
    }
}
