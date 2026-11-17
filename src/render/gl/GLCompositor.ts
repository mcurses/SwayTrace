/**
 * S44.1 — offscreen WebGL2 compositor for the per-layer blit-and-blend
 * chain (E44). Draws textured quads (layer surfaces, trail tiles,
 * shadow masks, lit canvases) and solid tint quads with the blend
 * modes the Canvas2D composite uses today. The output canvas lands in
 * the main 2D ctx as ONE drawImage per frame.
 *
 * Conventions follow RampTrailGL (E22.4): jsdom-safe constructor,
 * context-loss listeners with a permanent-failure latch, premultiplied
 * alpha throughout.
 *
 * Blend-mode mapping (premultiplied source and destination):
 *   source-over → (ONE, ONE_MINUS_SRC_ALPHA)
 *   lighter     → (ONE, ONE)                  additive
 *   screen      → (ONE, ONE_MINUS_SRC_COLOR)  s + d − s·d
 *   multiply    → (DST_COLOR, ONE_MINUS_SRC_ALPHA)
 *                 s·d + d·(1−αs) — exact vs Canvas2D 'multiply' on an
 *                 opaque destination; on transparent destination pixels
 *                 it degrades to leaving them transparent, which
 *                 matches what a multiply against black-transparent
 *                 background looks like in the composed frame.
 */

import { ScreenRect, screenRectToClipQuad } from './compositorMath';
import { liveDebug } from '../../debug/LiveDebugStream';
import { shouldLatchPermanentLoss } from './contextLossPolicy';

export type GLBlendMode = 'source-over' | 'lighter' | 'multiply' | 'screen';

const VERTEX_SRC = `#version 300 es
in vec2 a_pos;
in vec2 a_uv;
out vec2 v_uv;
void main() {
    v_uv = a_uv;
    gl_Position = vec4(a_pos, 0.0, 1.0);
}
`;

const FRAGMENT_SRC = `#version 300 es
precision mediump float;
in vec2 v_uv;
uniform sampler2D u_src;
uniform float u_alpha;
uniform float u_useSolid;
uniform vec3 u_color;
out vec4 fragColor;
void main() {
    vec4 t = texture(u_src, v_uv);
    // Premultiplied: scale BOTH rgb and a by u_alpha.
    vec4 texOut = vec4(t.rgb * u_alpha, t.a * u_alpha);
    vec4 solidOut = vec4(u_color * u_alpha, u_alpha);
    fragColor = mix(texOut, solidOut, u_useSolid);
}
`;

/** Texture cache entry — re-uploaded only when marked dirty. */
interface TexEntry {
    tex: WebGLTexture;
    dirty: boolean;
    width: number;
    height: number;
}

/** E62.7 — what a texture upload is, for the per-frame byte counters. */
export type GLUploadKind = 'trailTile' | 'scratch' | 'roadSurface' | 'lighting' | 'shadow' | 'other';

export class GLCompositor {
    private canvas: HTMLCanvasElement;
    private gl: WebGL2RenderingContext | null = null;
    private program: WebGLProgram | null = null;
    private vbo: WebGLBuffer | null = null;
    private vao: WebGLVertexArrayObject | null = null;
    private uAlpha: WebGLUniformLocation | null = null;
    private uUseSolid: WebGLUniformLocation | null = null;
    private uColor: WebGLUniformLocation | null = null;
    private uSrc: WebGLUniformLocation | null = null;
    private whiteTex: WebGLTexture | null = null;

    private textures = new Map<TexImageSource, TexEntry>();
    // S44.3 — reusable overlay framebuffer (night lit pass): static lit
    // texture + carve geometry render here, then composite as one quad.
    private overlayFbo: WebGLFramebuffer | null = null;
    private overlayTex: WebGLTexture | null = null;
    private overlayW = 0;
    private overlayH = 0;
    private enabled = false;
    private contextLost = false;
    private failedPermanently = false;
    /** E62.6 — times of recent losses; see contextLossPolicy. */
    private lossTimestamps: number[] = [];
    private now: () => number;
    /** S44.4 — per-frame counters for compositeBreakdown. */
    private uploadsThisFrame = 0;
    /** E62.7 — bytes sent to the GPU since begin(), by what they are. */
    private uploadBytesThisFrame: Record<GLUploadKind, number> = {
        trailTile: 0, scratch: 0, roadSurface: 0, lighting: 0, shadow: 0, other: 0,
    };

    constructor(options: { now?: () => number } = {}) {
        this.now = options.now ?? (() => Date.now());
        if (typeof document === 'undefined') {
            this.canvas = { width: 0, height: 0 } as HTMLCanvasElement;
            return;
        }
        this.canvas = document.createElement('canvas');
        this.canvas.width = 1;
        this.canvas.height = 1;

        let gl: WebGL2RenderingContext | null = null;
        try {
            gl = this.canvas.getContext('webgl2', {
                premultipliedAlpha: true,
                alpha: true,
                antialias: false,
            }) as WebGL2RenderingContext | null;
        } catch {
            gl = null;
        }
        if (!gl) return;

        this.canvas.addEventListener('webglcontextlost', (e) => {
            e.preventDefault();
            this.contextLost = true;
            // E62.6 — a loss now and then is normal on a phone; only a
            // burst (five within ten seconds) ends the GL path. Was: the
            // second loss of the whole session.
            if (shouldLatchPermanentLoss(this.lossTimestamps, this.now())) this.failedPermanently = true;
            if (liveDebug.enabled()) {
                liveDebug.emit({
                    t: typeof performance !== 'undefined' ? performance.now() : 0,
                    kind: 'glContextLost',
                    which: 'compositor',
                    lossesInWindow: this.lossTimestamps.length,
                    permanent: this.failedPermanently,
                });
            }
            this.textures.clear();
            this.overlayFbo = null;
            this.overlayTex = null;
            this.overlayW = 0;
            this.overlayH = 0;
        });
        this.canvas.addEventListener('webglcontextrestored', () => {
            if (this.failedPermanently) return;
            this.contextLost = false;
            this.setupResources();
            if (liveDebug.enabled()) {
                liveDebug.emit({
                    t: typeof performance !== 'undefined' ? performance.now() : 0,
                    kind: 'glContextRestored',
                    which: 'compositor',
                    usable: this.enabled,
                });
            }
        });

        this.gl = gl;
        this.setupResources();
    }

    private setupResources(): void {
        const gl = this.gl;
        if (!gl) return;
        this.enabled = false;

        const compile = (type: number, src: string): WebGLShader | null => {
            const sh = gl.createShader(type);
            if (!sh) return null;
            gl.shaderSource(sh, src);
            gl.compileShader(sh);
            if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
                console.warn('[GLCompositor] shader compile failed:', gl.getShaderInfoLog(sh));
                gl.deleteShader(sh);
                return null;
            }
            return sh;
        };
        const vs = compile(gl.VERTEX_SHADER, VERTEX_SRC);
        const fs = compile(gl.FRAGMENT_SHADER, FRAGMENT_SRC);
        if (!vs || !fs) {
            this.failedPermanently = true;
            return;
        }
        const program = gl.createProgram();
        if (!program) { this.failedPermanently = true; return; }
        gl.attachShader(program, vs);
        gl.attachShader(program, fs);
        gl.linkProgram(program);
        if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
            console.warn('[GLCompositor] program link failed:', gl.getProgramInfoLog(program));
            this.failedPermanently = true;
            return;
        }

        const vbo = gl.createBuffer();
        const vao = gl.createVertexArray();
        if (!vbo || !vao) { this.failedPermanently = true; return; }
        gl.bindVertexArray(vao);
        gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
        const aPos = gl.getAttribLocation(program, 'a_pos');
        const aUv = gl.getAttribLocation(program, 'a_uv');
        const STRIDE = 4 * 4;
        gl.enableVertexAttribArray(aPos);
        gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, STRIDE, 0);
        gl.enableVertexAttribArray(aUv);
        gl.vertexAttribPointer(aUv, 2, gl.FLOAT, false, STRIDE, 2 * 4);
        gl.bindVertexArray(null);

        // 1×1 white texture for solid quads (sampler must be bound).
        const whiteTex = gl.createTexture();
        if (!whiteTex) { this.failedPermanently = true; return; }
        gl.bindTexture(gl.TEXTURE_2D, whiteTex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([255, 255, 255, 255]));
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
        gl.bindTexture(gl.TEXTURE_2D, null);

        gl.enable(gl.BLEND);

        this.program = program;
        this.vbo = vbo;
        this.vao = vao;
        this.whiteTex = whiteTex;
        this.uAlpha = gl.getUniformLocation(program, 'u_alpha');
        this.uUseSolid = gl.getUniformLocation(program, 'u_useSolid');
        this.uColor = gl.getUniformLocation(program, 'u_color');
        this.uSrc = gl.getUniformLocation(program, 'u_src');
        this.textures.clear();
        this.enabled = true;
    }

    isSupported(): boolean {
        return this.enabled && !this.contextLost && !this.failedPermanently && this.gl !== null;
    }

    /** True once GL has failed for good — callers stop trying. */
    hasFailedPermanently(): boolean {
        return this.failedPermanently;
    }

    /**
     * Permanent unusability: explicit failure OR an environment that
     * never produced a WebGL2 context (jsdom, ancient browser).
     * Distinct from a transient `webglcontextlost` window.
     */
    isPermanentlyUnusable(): boolean {
        return this.failedPermanently || this.gl === null;
    }

    getTextureUploadsThisFrame(): number {
        return this.uploadsThisFrame;
    }

    /** E62.7 — the live counter object (reset by begin()); read it, do not keep it. */
    getUploadBytesThisFrame(): Readonly<Record<GLUploadKind, number>> {
        return this.uploadBytesThisFrame;
    }

    /**
     * Mark a source canvas changed so the next draw re-uploads it.
     * Cheap to call every time the source is repainted.
     */
    markDirty(source: TexImageSource): void {
        const entry = this.textures.get(source);
        if (entry) entry.dirty = true;
    }

    /** Drop every cached texture (track change). */
    clearTextureCache(): void {
        const gl = this.gl;
        if (gl) {
            for (const entry of this.textures.values()) gl.deleteTexture(entry.tex);
        }
        this.textures.clear();
    }

    /** Start a frame. Returns false when GL is unusable (use Canvas2D). */
    begin(width: number, height: number): boolean {
        const gl = this.gl;
        if (!gl || !this.isSupported()) return false;
        if (this.canvas.width !== width) this.canvas.width = width;
        if (this.canvas.height !== height) this.canvas.height = height;
        gl.viewport(0, 0, width, height);
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.useProgram(this.program);
        gl.bindVertexArray(this.vao);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
        gl.activeTexture(gl.TEXTURE0);
        gl.uniform1i(this.uSrc, 0);
        this.uploadsThisFrame = 0;
        const bytes = this.uploadBytesThisFrame;
        bytes.trailTile = 0; bytes.scratch = 0; bytes.roadSurface = 0;
        bytes.lighting = 0; bytes.shadow = 0; bytes.other = 0;
        return true;
    }

    private applyBlend(blend: GLBlendMode): void {
        const gl = this.gl!;
        switch (blend) {
            case 'lighter': gl.blendFunc(gl.ONE, gl.ONE); break;
            case 'screen': gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_COLOR); break;
            case 'multiply': gl.blendFunc(gl.DST_COLOR, gl.ONE_MINUS_SRC_ALPHA); break;
            default: gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); break;
        }
    }

    private ensureTexture(source: TexImageSource & { width: number; height: number }, kind: GLUploadKind = 'other'): WebGLTexture | null {
        const gl = this.gl;
        if (!gl) return null;
        let entry = this.textures.get(source);
        if (!entry) {
            // Leak guard: sources are keyed by canvas identity; manual
            // lighting rebakes mint new canvases, stranding old entries.
            // Past the cap, drop everything — next frame re-uploads the
            // live set (rare event, bounded cost).
            if (this.textures.size > 64) this.clearTextureCache();
            const tex = gl.createTexture();
            if (!tex) return null;
            entry = { tex, dirty: true, width: 0, height: 0 };
            this.textures.set(source, entry);
            gl.bindTexture(gl.TEXTURE_2D, tex);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        } else {
            gl.bindTexture(gl.TEXTURE_2D, entry.tex);
        }
        if (entry.dirty || entry.width !== source.width || entry.height !== source.height) {
            gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
            gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
            entry.dirty = false;
            entry.width = source.width;
            entry.height = source.height;
            this.uploadsThisFrame++;
            this.uploadBytesThisFrame[kind] += source.width * source.height * 4;
        }
        return entry.tex;
    }

    /**
     * Draw a source canvas as a quad covering `screenRect` (full source
     * stretched onto the rect — same semantics as
     * `drawImage(source, rect.x, rect.y, rect.w, rect.h)`).
     */
    drawTexture(
        source: HTMLCanvasElement,
        screenRect: ScreenRect,
        alpha: number,
        blend: GLBlendMode = 'source-over',
        kind: GLUploadKind = 'other',
    ): void {
        const gl = this.gl;
        if (!gl || !this.isSupported()) return;
        if (source.width === 0 || source.height === 0 || alpha <= 0) return;
        if (!this.ensureTexture(source, kind)) return;
        this.applyBlend(blend);
        gl.uniform1f(this.uAlpha, alpha);
        gl.uniform1f(this.uUseSolid, 0);
        const verts = screenRectToClipQuad(screenRect, this.canvas.width, this.canvas.height);
        gl.bufferData(gl.ARRAY_BUFFER, verts, gl.STREAM_DRAW);
        gl.drawArrays(gl.TRIANGLES, 0, 6);
    }

    /** Full-canvas solid-color quad (atmosphere tint). */
    drawSolid(r: number, g: number, b: number, alpha: number, blend: GLBlendMode): void {
        const gl = this.gl;
        if (!gl || !this.isSupported() || alpha <= 0) return;
        gl.bindTexture(gl.TEXTURE_2D, this.whiteTex);
        this.applyBlend(blend);
        gl.uniform1f(this.uAlpha, alpha);
        gl.uniform1f(this.uUseSolid, 1);
        gl.uniform3f(this.uColor, r / 255, g / 255, b / 255);
        const verts = screenRectToClipQuad(
            { x: 0, y: 0, w: this.canvas.width, h: this.canvas.height },
            this.canvas.width, this.canvas.height,
        );
        gl.bufferData(gl.ARRAY_BUFFER, verts, gl.STREAM_DRAW);
        gl.drawArrays(gl.TRIANGLES, 0, 6);
    }

    /**
     * S44.3 — bind the reusable overlay framebuffer (canvas-sized,
     * cleared transparent). Subsequent drawTexture/drawSolid/
     * drawTriangleFan calls render into it until endOverlay().
     */
    beginOverlay(): boolean {
        const gl = this.gl;
        if (!gl || !this.isSupported()) return false;
        const w = this.canvas.width;
        const h = this.canvas.height;
        if (!this.overlayFbo || !this.overlayTex || this.overlayW !== w || this.overlayH !== h) {
            if (this.overlayTex) gl.deleteTexture(this.overlayTex);
            if (this.overlayFbo) gl.deleteFramebuffer(this.overlayFbo);
            const tex = gl.createTexture();
            const fbo = gl.createFramebuffer();
            if (!tex || !fbo) return false;
            gl.bindTexture(gl.TEXTURE_2D, tex);
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
            gl.bindTexture(gl.TEXTURE_2D, null);
            gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
            gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
            if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
                gl.bindFramebuffer(gl.FRAMEBUFFER, null);
                gl.deleteTexture(tex);
                gl.deleteFramebuffer(fbo);
                return false;
            }
            this.overlayTex = tex;
            this.overlayFbo = fbo;
            this.overlayW = w;
            this.overlayH = h;
        } else {
            gl.bindFramebuffer(gl.FRAMEBUFFER, this.overlayFbo);
        }
        gl.viewport(0, 0, w, h);
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);
        return true;
    }

    /** Rebind the default framebuffer (the output canvas). */
    endOverlay(): void {
        const gl = this.gl;
        if (!gl) return;
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    }

    /**
     * Composite the overlay framebuffer onto the current target as a
     * full-canvas quad. V is flipped: FBO row 0 is the BOTTOM in GL,
     * but our quad convention puts v=0 at the screen TOP.
     */
    drawOverlay(alpha: number, blend: GLBlendMode): void {
        const gl = this.gl;
        if (!gl || !this.isSupported() || !this.overlayTex || alpha <= 0) return;
        gl.bindTexture(gl.TEXTURE_2D, this.overlayTex);
        this.applyBlend(blend);
        gl.uniform1f(this.uAlpha, alpha);
        gl.uniform1f(this.uUseSolid, 0);
        const verts = new Float32Array([
            // x, y, u, v — full clip-space quad, v flipped.
            -1, 1, 0, 1,
            -1, -1, 0, 0,
            1, 1, 1, 1,
            1, 1, 1, 1,
            -1, -1, 0, 0,
            1, -1, 1, 0,
        ]);
        gl.bufferData(gl.ARRAY_BUFFER, verts, gl.STREAM_DRAW);
        gl.drawArrays(gl.TRIANGLES, 0, 6);
    }

    /**
     * S44.3 — fill a convex polygon (screen-space points) with
     * destination-out: dst ← dst × (1 − α). Used for the car-shadow
     * and ramp carves inside the overlay framebuffer.
     */
    carveTriangleFan(points: readonly (readonly [number, number])[], alpha: number): void {
        const gl = this.gl;
        if (!gl || !this.isSupported() || points.length < 3 || alpha <= 0) return;
        const w = this.canvas.width;
        const h = this.canvas.height;
        const toClipX = (x: number) => (x / w) * 2 - 1;
        const toClipY = (y: number) => 1 - (y / h) * 2;
        const triCount = points.length - 2;
        const verts = new Float32Array(triCount * 3 * 4);
        let o = 0;
        for (let i = 1; i <= triCount; i++) {
            const tri = [points[0], points[i], points[i + 1]];
            for (const p of tri) {
                verts[o++] = toClipX(p[0]);
                verts[o++] = toClipY(p[1]);
                verts[o++] = 0;
                verts[o++] = 0;
            }
        }
        gl.bindTexture(gl.TEXTURE_2D, this.whiteTex);
        // destination-out: zero source contribution, scale dest by 1−αs.
        gl.blendFunc(gl.ZERO, gl.ONE_MINUS_SRC_ALPHA);
        gl.uniform1f(this.uAlpha, alpha);
        gl.uniform1f(this.uUseSolid, 1);
        gl.uniform3f(this.uColor, 0, 0, 0);
        gl.bufferData(gl.ARRAY_BUFFER, verts, gl.STREAM_DRAW);
        gl.drawArrays(gl.TRIANGLES, 0, triCount * 3);
    }

    /** Finish the frame; the returned canvas is drawImage-able. */
    end(): HTMLCanvasElement {
        const gl = this.gl;
        if (gl) {
            gl.bindVertexArray(null);
            gl.flush();
        }
        return this.canvas;
    }
}
