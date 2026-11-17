/**
 * E24.3 — WebGL2 point-light bake pipeline.
 *
 * Given a set of street lamps + a set of occluder polygons (bridge
 * deck silhouettes, mountain blobs, …) + one receiver layer's world
 * rect, produces a 2D canvas whose pixels show the cumulative lit
 * region on that receiver, with occluder shadow polygons subtracted
 * via point-light projection (line from lamp 3D position through
 * caster vertex, extended to the receiver plane).
 *
 * Per-lamp pass:
 *   1. Quad over the lamp's lit footprint on the receiver
 *      (circle of radius `lamp.radius`)
 *   2. Fragment shader: radial gradient with inverse-square attenuation,
 *      output = lamp colour × falloff
 *   3. For each occluder polygon: project its silhouette to the
 *      receiver plane via `projectShadowVertex`, draw as opaque
 *      black with destination-out so it punches a hole in the lit
 *      pixels
 *
 * Per-receiver-layer: accumulate per-lamp output with ADDITIVE blend.
 *
 * Self-disables when WebGL2 is unavailable (jsdom, ancient browsers):
 * `bake()` returns null and the runtime composite is a no-op.
 */

export interface PointLight3D {
    x: number;
    y: number;
    z: number;
}

export interface PointLight {
    /** World position of the bulb. */
    x: number;
    y: number;
    /** World height of the bulb above the world's z=0 plane. */
    height: number;
    /** Lit-cone radius on the receiver plane (world units). */
    radius: number;
    /** Bulb colour CSS string. */
    colorCss: string;
}

export interface OccluderPolygon {
    /** Polygon vertices in world XY. */
    vertices: [number, number][];
    /** World z of the polygon's top edge (the height a caster occludes from). */
    topZ: number;
}

export interface PointLightGLOptions {
    /** Resolution of the offscreen accumulator canvas. */
    width: number;
    height: number;
}

/**
 * Pure helper — project a caster vertex's shadow onto the receiver
 * plane along the line from the lamp through the vertex.
 *
 * Line from lamp L to caster vertex V, parameter t along (V - L):
 *   point(t) = L + t * (V - L)
 *   z(t) = Lz + t * (Vz - Lz)
 * Solve z = Rz:
 *   t = (Lz - Rz) / (Lz - Vz)
 * Shadow xy = lamp.xy + t * (caster.xy - lamp.xy).
 *
 * Caller is expected to call only when `lamp.z > caster.z > receiverZ`.
 * The degenerate case `caster.z === lamp.z` returns the lamp xy as a
 * safe fallback (parallel ray, no projection onto a finite plane).
 */
export function projectShadowVertex(
    lamp: PointLight3D,
    caster: PointLight3D,
    receiverZ: number,
): [number, number] {
    const denom = lamp.z - caster.z;
    if (denom === 0) return [lamp.x, lamp.y];
    const t = (lamp.z - receiverZ) / denom;
    return [
        lamp.x + t * (caster.x - lamp.x),
        lamp.y + t * (caster.y - lamp.y),
    ];
}

const VERTEX_SHADER_SRC = `#version 300 es
in vec2 a_pos;
in vec2 a_uv;
out vec2 v_uv;
uniform vec4 u_xform; // x, y, w, h of the screen-space NDC rect
void main() {
    v_uv = a_uv;
    vec2 ndc = vec2(
        u_xform.x + a_pos.x * u_xform.z,
        u_xform.y + a_pos.y * u_xform.w
    );
    gl_Position = vec4(ndc, 0.0, 1.0);
}
`;

const LAMP_FRAG_SRC = `#version 300 es
precision mediump float;
in vec2 v_uv;
uniform vec3 u_color;
out vec4 fragColor;
void main() {
    // UV ∈ [0, 1]; center at (0.5, 0.5), edge at 0.5.
    vec2 d = v_uv - vec2(0.5);
    float r = length(d) * 2.0;
    if (r >= 1.0) discard;
    // P079 — was (1 - r*r) * 1.4 clamped which created a flat-white
    // saturated disc out to ~55% of the radius (no gradient, ugly).
    // Plain (1 - r*r) squared gives a smooth peak-to-zero gradient
    // with a properly bright centre and a natural soft edge.
    float fall = 1.0 - r * r;
    fall *= fall;
    fragColor = vec4(u_color * fall, fall);
}
`;

const SHADOW_FRAG_SRC = `#version 300 es
precision mediump float;
out vec4 fragColor;
void main() {
    fragColor = vec4(1.0); // any non-zero, blending consumes it
}
`;

export class PointLightGL {
    private canvas: HTMLCanvasElement;
    private gl: WebGL2RenderingContext | null = null;
    private lampProgram: WebGLProgram | null = null;
    private shadowProgram: WebGLProgram | null = null;
    private quadBuf: WebGLBuffer | null = null;
    private quadVao: WebGLVertexArrayObject | null = null;
    private polyBuf: WebGLBuffer | null = null;
    private polyVao: WebGLVertexArrayObject | null = null;
    private uXformLamp: WebGLUniformLocation | null = null;
    private uColorLamp: WebGLUniformLocation | null = null;
    private uXformShadow: WebGLUniformLocation | null = null;
    private enabled = false;
    private disposed = false;

    constructor(opts: PointLightGLOptions) {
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
        if (!gl) return;

        const lampProgram = this.compileProgram(gl, VERTEX_SHADER_SRC, LAMP_FRAG_SRC);
        const shadowProgram = this.compileProgram(gl, VERTEX_SHADER_SRC, SHADOW_FRAG_SRC);
        if (!lampProgram || !shadowProgram) return;

        const quadBuf = gl.createBuffer();
        const quadVao = gl.createVertexArray();
        const polyBuf = gl.createBuffer();
        const polyVao = gl.createVertexArray();
        if (!quadBuf || !quadVao || !polyBuf || !polyVao) return;

        // Quad VAO: unit square (0..1, 0..1) for both position and UV.
        const quadData = new Float32Array([
            0, 0, 0, 0,
            1, 0, 1, 0,
            1, 1, 1, 1,
            0, 0, 0, 0,
            1, 1, 1, 1,
            0, 1, 0, 1,
        ]);
        gl.bindVertexArray(quadVao);
        gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
        gl.bufferData(gl.ARRAY_BUFFER, quadData, gl.STATIC_DRAW);
        const lampPos = gl.getAttribLocation(lampProgram, 'a_pos');
        const lampUv = gl.getAttribLocation(lampProgram, 'a_uv');
        gl.enableVertexAttribArray(lampPos);
        gl.vertexAttribPointer(lampPos, 2, gl.FLOAT, false, 16, 0);
        gl.enableVertexAttribArray(lampUv);
        gl.vertexAttribPointer(lampUv, 2, gl.FLOAT, false, 16, 8);
        gl.bindVertexArray(null);

        // Poly VAO: dynamic stream of (x, y, 0, 0) — same vertex shader,
        // UV unused for shadow polys but stride must match.
        gl.bindVertexArray(polyVao);
        gl.bindBuffer(gl.ARRAY_BUFFER, polyBuf);
        const shadowPos = gl.getAttribLocation(shadowProgram, 'a_pos');
        const shadowUv = gl.getAttribLocation(shadowProgram, 'a_uv');
        gl.enableVertexAttribArray(shadowPos);
        gl.vertexAttribPointer(shadowPos, 2, gl.FLOAT, false, 16, 0);
        gl.enableVertexAttribArray(shadowUv);
        gl.vertexAttribPointer(shadowUv, 2, gl.FLOAT, false, 16, 8);
        gl.bindVertexArray(null);

        this.gl = gl;
        this.lampProgram = lampProgram;
        this.shadowProgram = shadowProgram;
        this.quadBuf = quadBuf;
        this.quadVao = quadVao;
        this.polyBuf = polyBuf;
        this.polyVao = polyVao;
        this.uXformLamp = gl.getUniformLocation(lampProgram, 'u_xform');
        this.uColorLamp = gl.getUniformLocation(lampProgram, 'u_color');
        this.uXformShadow = gl.getUniformLocation(shadowProgram, 'u_xform');
        this.enabled = true;
    }

    isEnabled(): boolean {
        return this.enabled && !this.disposed;
    }

    /** E62.5 — true once the browser has taken the context away (or it was released). */
    isContextLost(): boolean {
        return !this.gl || this.gl.isContextLost();
    }

    getOutputCanvas(): HTMLCanvasElement {
        return this.canvas;
    }

    /**
     * Render all lamps + occluder shadows for one receiver layer.
     * Returns a freshly-allocated HTMLCanvasElement (caller owns it
     * and is expected to `drawImage` it at the world rect's screen
     * position with `globalCompositeOperation = 'screen'`).
     *
     * Returns null when WebGL2 unavailable.
     */
    bake(
        lights: PointLight[],
        occluders: OccluderPolygon[],
        receiverZ: number,
        worldRect: { x: number; y: number; w: number; h: number },
        outResolution?: { width: number; height: number },
    ): HTMLCanvasElement | null {
        if (!this.gl || !this.enabled) return null;
        const gl = this.gl;
        if (gl.isContextLost()) return null;
        const W = outResolution?.width ?? this.canvas.width;
        const H = outResolution?.height ?? this.canvas.height;
        if (this.canvas.width !== W) this.canvas.width = W;
        if (this.canvas.height !== H) this.canvas.height = H;
        gl.viewport(0, 0, W, H);
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);

        // World → NDC for the worldRect window. NDC x in [-1, 1] for
        // worldRect.x..worldRect.x+w, y in [-1, 1] for the y range
        // (inverted because GL's y points up).
        const worldToNDCX = (wx: number): number =>
            ((wx - worldRect.x) / worldRect.w) * 2 - 1;
        const worldToNDCY = (wy: number): number =>
            1 - ((wy - worldRect.y) / worldRect.h) * 2;
        const worldSizeToNDCX = (ww: number): number => (ww / worldRect.w) * 2;
        const worldSizeToNDCY = (wh: number): number => (wh / worldRect.h) * 2;

        for (const lamp of lights) {
            // Cull: lamp must be above receiver to illuminate it.
            if (lamp.height <= receiverZ) continue;
            const r = lamp.radius;
            // Lit-quad world rect.
            const wx = lamp.x - r;
            const wy = lamp.y - r;
            const ww = 2 * r;
            const wh = 2 * r;
            // NDC rect (lamp quad).
            const ndcX = worldToNDCX(wx);
            const ndcY = worldToNDCY(wy + wh); // y is flipped, so use bottom
            const ndcW = worldSizeToNDCX(ww);
            const ndcH = worldSizeToNDCY(wh);

            // Draw lamp halo with ADDITIVE blending into accumulator.
            gl.enable(gl.BLEND);
            gl.blendFunc(gl.ONE, gl.ONE);
            gl.useProgram(this.lampProgram!);
            gl.uniform4f(this.uXformLamp!, ndcX, ndcY, ndcW, ndcH);
            const rgb = parseColor(lamp.colorCss);
            gl.uniform3f(this.uColorLamp!, rgb.r, rgb.g, rgb.b);
            gl.bindVertexArray(this.quadVao!);
            gl.drawArrays(gl.TRIANGLES, 0, 6);
            gl.bindVertexArray(null);

            // Subtract shadow polygons for this lamp (DST_OUT).
            //
            // P100 — scissor the DST_OUT to the lamp's quad pixel rect.
            // Without this, the projected shadow polygon (which can extend
            // FAR past the lamp's halo, e.g. by ~2.8× when bulb sits at
            // z=78 over a bridge at z=50) erases pixels of every other
            // lamp it crosses in the accumulator. The lamp's actual
            // contribution lives entirely inside its [lamp.x ± r, lamp.y ± r]
            // quad (the lamp-fragment shader discards r ≥ 1), so clipping
            // the erase to that rect is lossless for THIS lamp and stops
            // it from corrupting other lamps' contributions.
            if (occluders.length > 0) {
                // Convert the lamp quad's NDC rect to pixel-space scissor box.
                // ndcX/ndcY are bottom-left NDC; ndcW/ndcH are NDC sizes.
                // GL pixel coords: origin bottom-left, x rightward, y upward.
                const pxLeft = (ndcX + 1) * 0.5 * W;
                const pxBottom = (ndcY + 1) * 0.5 * H;
                const pxWidth = ndcW * 0.5 * W;
                const pxHeight = ndcH * 0.5 * H;
                const sx0 = Math.max(0, Math.floor(pxLeft));
                const sy0 = Math.max(0, Math.floor(pxBottom));
                const sx1 = Math.min(W, Math.ceil(pxLeft + pxWidth));
                const sy1 = Math.min(H, Math.ceil(pxBottom + pxHeight));
                const sw = Math.max(0, sx1 - sx0);
                const sh = Math.max(0, sy1 - sy0);
                if (sw > 0 && sh > 0) {
                    gl.enable(gl.SCISSOR_TEST);
                    gl.scissor(sx0, sy0, sw, sh);
                    gl.blendFunc(gl.ZERO, gl.ONE_MINUS_SRC_ALPHA);
                    gl.useProgram(this.shadowProgram!);
                    gl.uniform4f(this.uXformShadow!, 0, 0, 1, 1); // identity in NDC
                    gl.bindVertexArray(this.polyVao!);
                    for (const occ of occluders) {
                        if (occ.topZ <= receiverZ || occ.topZ >= lamp.height) continue;
                        const projected: [number, number][] = occ.vertices.map(v =>
                            projectShadowVertex(
                                { x: lamp.x, y: lamp.y, z: lamp.height },
                                { x: v[0], y: v[1], z: occ.topZ },
                                receiverZ,
                            ),
                        );
                        const triCount = projected.length - 2;
                        if (triCount < 1) continue;
                        const verts = new Float32Array(triCount * 3 * 4);
                        for (let i = 0; i < triCount; i++) {
                            // Fan triangulation v0, v[i+1], v[i+2].
                            const tri: [number, number][] = [
                                projected[0], projected[i + 1], projected[i + 2],
                            ];
                            for (let k = 0; k < 3; k++) {
                                const base = (i * 3 + k) * 4;
                                verts[base + 0] = worldToNDCX(tri[k][0]);
                                verts[base + 1] = worldToNDCY(tri[k][1]);
                                verts[base + 2] = 0;
                                verts[base + 3] = 0;
                            }
                        }
                        // Reinterpret xform so the vertex shader pass-through:
                        // we already pre-baked NDC into pos; use xform = (0,0,1,1)
                        // so gl_Position = vec4(pos, 0, 1).
                        gl.bindBuffer(gl.ARRAY_BUFFER, this.polyBuf!);
                        gl.bufferData(gl.ARRAY_BUFFER, verts, gl.DYNAMIC_DRAW);
                        gl.drawArrays(gl.TRIANGLES, 0, triCount * 3);
                    }
                    gl.bindVertexArray(null);
                    gl.disable(gl.SCISSOR_TEST);
                }
            }
        }

        // Copy the GL canvas pixels into a fresh 2D canvas so callers
        // can keep it across frames without worrying about the GL ctx
        // being reused on the next bake.
        if (typeof document === 'undefined') return null;
        const out = document.createElement('canvas');
        out.width = W;
        out.height = H;
        const c2d = out.getContext('2d');
        if (!c2d) return null;
        c2d.drawImage(this.canvas, 0, 0);
        return out;
    }

    dispose(): void {
        if (this.disposed) return;
        this.disposed = true;
        const gl = this.gl;
        if (!gl) return;
        if (this.lampProgram) gl.deleteProgram(this.lampProgram);
        if (this.shadowProgram) gl.deleteProgram(this.shadowProgram);
        if (this.quadBuf) gl.deleteBuffer(this.quadBuf);
        if (this.polyBuf) gl.deleteBuffer(this.polyBuf);
        if (this.quadVao) gl.deleteVertexArray(this.quadVao);
        if (this.polyVao) gl.deleteVertexArray(this.polyVao);
        this.lampProgram = null;
        this.shadowProgram = null;
        this.quadBuf = null;
        this.polyBuf = null;
        this.quadVao = null;
        this.polyVao = null;
        // E62.5 — hand the context and its drawing buffer back now. Browsers
        // cap live WebGL contexts (iOS Safari at a handful) and only free a
        // dropped one at some later collection.
        try { gl.getExtension('WEBGL_lose_context')?.loseContext(); } catch { /* already gone */ }
        this.canvas.width = 0;
        this.canvas.height = 0;
        this.gl = null;
        this.enabled = false;
    }

    private compileProgram(gl: WebGL2RenderingContext, vs: string, fs: string): WebGLProgram | null {
        const compile = (type: number, src: string) => {
            const sh = gl.createShader(type);
            if (!sh) return null;
            gl.shaderSource(sh, src);
            gl.compileShader(sh);
            if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
                gl.deleteShader(sh);
                return null;
            }
            return sh;
        };
        const v = compile(gl.VERTEX_SHADER, vs);
        const f = compile(gl.FRAGMENT_SHADER, fs);
        if (!v || !f) return null;
        const prog = gl.createProgram();
        if (!prog) return null;
        gl.attachShader(prog, v);
        gl.attachShader(prog, f);
        gl.linkProgram(prog);
        gl.deleteShader(v);
        gl.deleteShader(f);
        if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
            gl.deleteProgram(prog);
            return null;
        }
        return prog;
    }
}

function parseColor(css: string): { r: number; g: number; b: number } {
    const m = css.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
    if (!m) return { r: 1, g: 1, b: 1 };
    return {
        r: parseInt(m[1], 10) / 255,
        g: parseInt(m[2], 10) / 255,
        b: parseInt(m[3], 10) / 255,
    };
}
