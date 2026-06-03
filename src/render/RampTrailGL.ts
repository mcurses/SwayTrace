/**
 * E22.2 — WebGL2 pipeline scaffolding for textured-quad warp rendering.
 *
 * Renders a textured quad (the per-ramp warp polygon) sampled from a
 * source canvas region (the LO-layer trail tile) via fragment-shader
 * UV interpolation — perspective-correct because the GPU does the
 * barycentric interpolation per pixel.
 *
 * Public surface intentionally narrow: caller pushes one quad at a
 * time (`setSourceFromCanvas` + `drawWarpQuad`) and blits the offscreen
 * output back onto the main 2D ctx via `getOutputCanvas`.
 *
 * jsdom / no-WebGL2 fallback: constructor self-disables and every
 * method becomes a no-op. `isEnabled()` lets callers branch if they
 * want to skip the work entirely.
 */

export interface SrcRect {
    x: number;
    y: number;
    w: number;
    h: number;
}

export interface RampTrailGLOptions {
    width: number;
    height: number;
}

export function worldToUV(
    wx: number,
    wy: number,
    srcRect: SrcRect,
): [number, number] {
    const u = srcRect.w > 0 ? (wx - srcRect.x) / srcRect.w : 0;
    const v = srcRect.h > 0 ? (wy - srcRect.y) / srcRect.h : 0;
    return [u, v];
}

export function screenToNDC(
    sx: number,
    sy: number,
    canvasW: number,
    canvasH: number,
): [number, number] {
    const ndcX = canvasW > 0 ? (sx / canvasW) * 2 - 1 : 0;
    const ndcY = canvasH > 0 ? 1 - (sy / canvasH) * 2 : 0;
    return [ndcX, ndcY];
}

const VERTEX_SHADER_SRC = `#version 300 es
in vec2 a_pos;
in vec2 a_uv;
out vec2 v_uv;
void main() {
    v_uv = a_uv;
    gl_Position = vec4(a_pos, 0.0, 1.0);
}
`;

const FRAGMENT_SHADER_SRC = `#version 300 es
precision mediump float;
in vec2 v_uv;
uniform sampler2D u_src;
uniform float u_alpha;
out vec4 fragColor;
void main() {
    vec4 c = texture(u_src, v_uv);
    fragColor = vec4(c.rgb, c.a * u_alpha);
}
`;

export class RampTrailGL {
    private canvas: HTMLCanvasElement;
    private gl: WebGL2RenderingContext | null = null;
    private program: WebGLProgram | null = null;
    private vbo: WebGLBuffer | null = null;
    private vao: WebGLVertexArrayObject | null = null;
    private tex: WebGLTexture | null = null;
    private uAlphaLoc: WebGLUniformLocation | null = null;
    private uSrcLoc: WebGLUniformLocation | null = null;
    private enabled = false;
    private disposed = false;
    // E22.4 — context-loss bookkeeping. On each `webglcontextlost` we
    // suspend drawing; on `webglcontextrestored` we recompile shaders
    // and re-enable. If we lose context too often (PERMANENT_LOSS_COUNT
    // events inside PERMANENT_LOSS_WINDOW_MS), we give up permanently
    // — the game falls back to flat-grey ramps.
    private readonly PERMANENT_LOSS_COUNT = 5;
    private readonly PERMANENT_LOSS_WINDOW_MS = 10_000;
    private lossTimestamps: number[] = [];
    private permanentlyDisabled = false;
    private contextLost = false;
    private boundOnLost: ((e: Event) => void) | null = null;
    private boundOnRestored: ((e: Event) => void) | null = null;

    constructor(opts: RampTrailGLOptions) {
        if (typeof document === 'undefined') {
            this.canvas = { width: opts.width, height: opts.height } as HTMLCanvasElement;
            return;
        }
        this.canvas = document.createElement('canvas');
        this.canvas.width = opts.width;
        this.canvas.height = opts.height;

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

        if (!gl) {
            // jsdom and ancient browsers — silently disable. The caller
            // checks isEnabled() and falls back to no-trails-on-ramps.
            return;
        }

        // E22.4 — wire context-loss listeners. We hang onto the bound
        // refs so dispose() can detach them.
        this.boundOnLost = (e: Event) => this.handleContextLost(e);
        this.boundOnRestored = () => this.handleContextRestored();
        this.canvas.addEventListener('webglcontextlost', this.boundOnLost);
        this.canvas.addEventListener('webglcontextrestored', this.boundOnRestored);

        const program = this.compileProgram(gl, VERTEX_SHADER_SRC, FRAGMENT_SHADER_SRC);
        if (!program) {
            return;
        }

        const vbo = gl.createBuffer();
        const vao = gl.createVertexArray();
        const tex = gl.createTexture();
        if (!vbo || !vao || !tex) {
            return;
        }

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

        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.bindTexture(gl.TEXTURE_2D, null);

        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

        this.gl = gl;
        this.program = program;
        this.vbo = vbo;
        this.vao = vao;
        this.tex = tex;
        this.uAlphaLoc = gl.getUniformLocation(program, 'u_alpha');
        this.uSrcLoc = gl.getUniformLocation(program, 'u_src');
        this.enabled = true;
    }

    isEnabled(): boolean {
        return this.enabled
            && !this.disposed
            && !this.contextLost
            && !this.permanentlyDisabled;
    }

    getOutputCanvas(): HTMLCanvasElement {
        return this.canvas;
    }

    resize(width: number, height: number): void {
        if (this.canvas.width !== width) this.canvas.width = width;
        if (this.canvas.height !== height) this.canvas.height = height;
        if (this.gl) {
            this.gl.viewport(0, 0, width, height);
        }
    }

    beginFrame(): void {
        if (!this.gl || !this.isEnabled()) return;
        this.gl.viewport(0, 0, this.canvas.width, this.canvas.height);
        this.gl.clearColor(0, 0, 0, 0);
        this.gl.clear(this.gl.COLOR_BUFFER_BIT);
    }

    setSourceFromCanvas(srcCanvas: HTMLCanvasElement | OffscreenCanvas): void {
        if (!this.gl || !this.tex || !this.isEnabled()) return;
        const gl = this.gl;
        gl.bindTexture(gl.TEXTURE_2D, this.tex);
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
        // P101 — flip Y on upload so canvas (Y-down) and GL texture (Y-up)
        // align: a UV (u, v) computed from canvas/world coords reads the
        // matching source pixel. Without this the texture sampled in the
        // fragment shader is vertically mirrored; the ramp lit overlay
        // ends up sampling the WRONG row of the rampLitCanvas, so the
        // lamp halos baked at one Y-position appear projected at a
        // different Y on the warp polygon (and most of the polygon
        // samples empty source pixels — visible as "warp surface dark").
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
        gl.texImage2D(
            gl.TEXTURE_2D,
            0,
            gl.RGBA,
            gl.RGBA,
            gl.UNSIGNED_BYTE,
            srcCanvas as TexImageSource,
        );
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
        gl.bindTexture(gl.TEXTURE_2D, null);
    }

    drawWarpQuad(
        screenCorners: [number, number][],
        textureUVs: [number, number][],
        alpha = 1,
    ): void {
        if (!this.gl || !this.program || !this.vao || !this.vbo || !this.tex) return;
        if (!this.isEnabled()) return;
        if (screenCorners.length !== 4 || textureUVs.length !== 4) return;
        const gl = this.gl;
        const w = this.canvas.width;
        const h = this.canvas.height;

        const ndc0 = screenToNDC(screenCorners[0][0], screenCorners[0][1], w, h);
        const ndc1 = screenToNDC(screenCorners[1][0], screenCorners[1][1], w, h);
        const ndc2 = screenToNDC(screenCorners[2][0], screenCorners[2][1], w, h);
        const ndc3 = screenToNDC(screenCorners[3][0], screenCorners[3][1], w, h);

        const verts = new Float32Array([
            ndc0[0], ndc0[1], textureUVs[0][0], textureUVs[0][1],
            ndc1[0], ndc1[1], textureUVs[1][0], textureUVs[1][1],
            ndc2[0], ndc2[1], textureUVs[2][0], textureUVs[2][1],
            ndc0[0], ndc0[1], textureUVs[0][0], textureUVs[0][1],
            ndc2[0], ndc2[1], textureUVs[2][0], textureUVs[2][1],
            ndc3[0], ndc3[1], textureUVs[3][0], textureUVs[3][1],
        ]);

        gl.useProgram(this.program);
        gl.bindVertexArray(this.vao);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
        gl.bufferData(gl.ARRAY_BUFFER, verts, gl.DYNAMIC_DRAW);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, this.tex);
        if (this.uSrcLoc) gl.uniform1i(this.uSrcLoc, 0);
        if (this.uAlphaLoc) gl.uniform1f(this.uAlphaLoc, alpha);
        gl.drawArrays(gl.TRIANGLES, 0, 6);
        gl.bindVertexArray(null);
        gl.bindTexture(gl.TEXTURE_2D, null);
    }

    dispose(): void {
        if (this.disposed) return;
        this.disposed = true;
        if (this.boundOnLost && this.canvas && typeof this.canvas.removeEventListener === 'function') {
            this.canvas.removeEventListener('webglcontextlost', this.boundOnLost);
        }
        if (this.boundOnRestored && this.canvas && typeof this.canvas.removeEventListener === 'function') {
            this.canvas.removeEventListener('webglcontextrestored', this.boundOnRestored);
        }
        this.boundOnLost = null;
        this.boundOnRestored = null;
        const gl = this.gl;
        if (!gl) return;
        if (this.program) gl.deleteProgram(this.program);
        if (this.vbo) gl.deleteBuffer(this.vbo);
        if (this.vao) gl.deleteVertexArray(this.vao);
        if (this.tex) gl.deleteTexture(this.tex);
        this.program = null;
        this.vbo = null;
        this.vao = null;
        this.tex = null;
        this.gl = null;
        this.enabled = false;
    }

    /**
     * E22.4 — fire on `webglcontextlost`. The default event behaviour
     * skips emitting `webglcontextrestored`; we have to preventDefault
     * for the browser to attempt restoration. Record the timestamp so
     * the next handler can decide whether the failure rate is high
     * enough to give up.
     */
    private handleContextLost(e: Event): void {
        e.preventDefault();
        this.contextLost = true;
        this.program = null;
        this.vbo = null;
        this.vao = null;
        this.tex = null;
        this.uAlphaLoc = null;
        this.uSrcLoc = null;
        const now = Date.now();
        this.lossTimestamps.push(now);
        const cutoff = now - this.PERMANENT_LOSS_WINDOW_MS;
        while (this.lossTimestamps.length > 0 && this.lossTimestamps[0] < cutoff) {
            this.lossTimestamps.shift();
        }
        if (this.lossTimestamps.length >= this.PERMANENT_LOSS_COUNT) {
            this.permanentlyDisabled = true;
            this.enabled = false;
        }
    }

    /**
     * E22.4 — fire on `webglcontextrestored`. Recompile the program,
     * re-create buffers + texture, and re-enable drawing. If shader
     * compilation fails this time, stay disabled until a future restore.
     */
    private handleContextRestored(): void {
        if (this.permanentlyDisabled || this.disposed) return;
        const gl = this.gl;
        if (!gl) return;
        const program = this.compileProgram(gl, VERTEX_SHADER_SRC, FRAGMENT_SHADER_SRC);
        const vbo = gl.createBuffer();
        const vao = gl.createVertexArray();
        const tex = gl.createTexture();
        if (!program || !vbo || !vao || !tex) {
            return;
        }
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
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.bindTexture(gl.TEXTURE_2D, null);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        this.program = program;
        this.vbo = vbo;
        this.vao = vao;
        this.tex = tex;
        this.uAlphaLoc = gl.getUniformLocation(program, 'u_alpha');
        this.uSrcLoc = gl.getUniformLocation(program, 'u_src');
        this.contextLost = false;
        this.enabled = true;
    }

    private compileProgram(
        gl: WebGL2RenderingContext,
        vsSrc: string,
        fsSrc: string,
    ): WebGLProgram | null {
        const vs = this.compileShader(gl, gl.VERTEX_SHADER, vsSrc);
        const fs = this.compileShader(gl, gl.FRAGMENT_SHADER, fsSrc);
        if (!vs || !fs) return null;
        const prog = gl.createProgram();
        if (!prog) return null;
        gl.attachShader(prog, vs);
        gl.attachShader(prog, fs);
        gl.linkProgram(prog);
        if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
            gl.deleteProgram(prog);
            gl.deleteShader(vs);
            gl.deleteShader(fs);
            return null;
        }
        gl.deleteShader(vs);
        gl.deleteShader(fs);
        return prog;
    }

    private compileShader(
        gl: WebGL2RenderingContext,
        type: number,
        src: string,
    ): WebGLShader | null {
        const sh = gl.createShader(type);
        if (!sh) return null;
        gl.shaderSource(sh, src);
        gl.compileShader(sh);
        if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
            gl.deleteShader(sh);
            return null;
        }
        return sh;
    }
}
