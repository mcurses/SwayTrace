/**
 * E35.3 — ramp / warp surface pass — extracted verbatim from
 * WorldRenderer. drawRampSurfaces draws the diagonal warp polygon for
 * each ramp transition with per-layer alpha + UV mapping into the
 * RampTrailGL atlas + per-lamp nightlight composite. Pure code move.
 */
import type Track from '../components/Playfield/Track';
import type Player from '../components/Player/Player';
import type { LayerTransitionController } from '../race/LayerTransitionController';
import { HEIGHT_PER_LAYER } from './geometry';
import { RampTrailGL, worldToUV } from './RampTrailGL';
import { liveDebug } from '../debug/LiveDebugStream';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type WR = any;

export class RampRenderer {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    constructor(private wr: any) {}

    /** E62.7 — reused copy target for the trail under a ramp. */
    private trailRegionScratch: HTMLCanvasElement | null = null;

    private get s(): WR {
        return this.wr as unknown as WR;
    }

    drawRampSurfaces(
        ctx: CanvasRenderingContext2D,
        receiverLayer: number,
        factorForLayer: (L: number) => number,
        worldScale: number,
        canvasCenterX: number,
        canvasCenterY: number,
        pivotX: number,
        pivotY: number,
        layerAlpha: number,
        layerTransitions: LayerTransitionController,
        streetLamps?: readonly import('../decor/streetLamps').StreetLamp[],
        nightStrength: number = 0,
        track?: Track,
    ): void {
        const transitions = layerTransitions.getTransitions();
        if (transitions.length === 0) return;

        let touchedAny = false;
        const worldToScreen = (wx: number, wy: number, k: number): [number, number] => [
            canvasCenterX + (wx - pivotX) * k,
            canvasCenterY + (wy - pivotY) * k,
        ];

        // E22.3 — perspective-correct trail pass. Lazily build the WebGL
        // helper sized to the current canvas; resize() is a no-op when
        // the size is already correct. Touched flag means: a ramp at
        // this receiverLayer actually had trail content to sample.
        const canvasW = this.s.canvasSizeRef.width;
        const canvasH = this.s.canvasSizeRef.height;
        if (!this.s.rampTrailGL) {
            this.s.rampTrailGL = new RampTrailGL({ width: canvasW, height: canvasH });
        } else {
            this.s.rampTrailGL.resize(canvasW, canvasH);
        }
        const gl = this.s.rampTrailGL;
        const glEnabled = gl.isEnabled();
        let glTouched = false;
        // P084 — second GL instance for the per-ramp lit-canvas warp.
        // Same RampTrailGL class, separate output canvas so trails can
        // be blitted with default compositing and lit pixels with
        // 'lighter' (additive).
        if (!this.s.rampLightGL) {
            this.s.rampLightGL = new RampTrailGL({ width: canvasW, height: canvasH });
        } else {
            this.s.rampLightGL.resize(canvasW, canvasH);
        }
        const litGL = this.s.rampLightGL;
        const dbgDisableRampWarpLight = typeof window !== 'undefined'
            && (window as unknown as { __SWAYTRACE_DISABLE_RAMP_WARP_LIGHT__?: boolean })
                .__SWAYTRACE_DISABLE_RAMP_WARP_LIGHT__ === true;
        const litGLEnabled = litGL.isEnabled() && nightStrength > 0.02 && !!track && !dbgDisableRampWarpLight;
        let litGLTouched = false;
        const litWR = litGLEnabled ? track!.getLightingWorldRect() : null;
        if (litGLEnabled && litWR) {
            litGL.beginFrame();
        }
        // E22.4 — per-frame cap. Above N=4 visible ramps, skip the rest
        // (rare; the typical screen has 0–2 ramps in view). Perf counters
        // accumulate into frameCompStats so the live-debug log can verify
        // the ≤1ms budget.
        const MAX_GL_RAMPS_PER_FRAME = 4;
        const debugOnGL = liveDebug.enabled();
        let glDrawn = 0;
        let glCulled = 0;
        const glT0 = debugOnGL ? performance.now() : 0;

        for (const t of transitions) {
            // Paint each ramp exactly once — during its HIGH layer's pass —
            // so the seam visually meets the high layer's road. Skip
            // degenerate same-layer entries (chunker shouldn't emit those
            // but guard anyway).
            if (t.fromLayer === t.toLayer) continue;
            const lo = Math.min(t.fromLayer, t.toLayer);
            const hi = Math.max(t.fromLayer, t.toLayer);
            if (hi !== receiverLayer) continue;
            // E18.4 — visible warp uses the gameplay polygon so the
            // tilted ramp stays inside the seam zone. Track carves
            // each per-layer canvas asymmetrically with renderExtension
            // so the chunker's ribbon overlap stays hidden behind it.
            const poly = t.polygon;
            if (poly.length < 4) continue;

            const kLo = worldScale * factorForLayer(lo);
            const kHi = worldScale * factorForLayer(hi);

            // Polygon vertex order from buildSeamPolygon (LayerChunker):
            //   v0 = prev + n   (fromLayer-side, +normal)
            //   v1 = next + n   (toLayer-side,   +normal)
            //   v2 = next - n   (toLayer-side,   -normal)
            //   v3 = prev - n   (fromLayer-side, -normal)
            // "fromLayer-side" maps to `lo` when fromLayer < toLayer, else
            // to `hi`. We always want the low-factor corners on the side
            // that touches the low layer's road and the high-factor corners
            // on the side touching the high layer's road.
            const fromIsLo = t.fromLayer === lo;
            const kFor = (vIdx: number): number => {
                // v0, v3 are on the fromLayer side; v1, v2 on the toLayer side.
                const isFromSide = vIdx === 0 || vIdx === 3;
                const onLowSide = isFromSide ? fromIsLo : !fromIsLo;
                return onLowSide ? kLo : kHi;
            };

            const s0 = worldToScreen(poly[0][0], poly[0][1], kFor(0));
            const s1 = worldToScreen(poly[1][0], poly[1][1], kFor(1));
            const s2 = worldToScreen(poly[2][0], poly[2][1], kFor(2));
            const s3 = worldToScreen(poly[3][0], poly[3][1], kFor(3));

            if (!touchedAny) {
                touchedAny = true;
                ctx.save();
                ctx.setTransform(1, 0, 0, 1, 0, 0);
                ctx.globalAlpha = layerAlpha;
                // Debug-toggle: window.__SWAYTRACE_RAMP_DEBUG__ === true
                // makes the warp magenta so the harness can see exactly
                // which pixels the warp covers vs. anything else painting
                // in the seam area.
                const debugColor = (typeof window !== 'undefined' && (window as any).__SWAYTRACE_RAMP_DEBUG__);
                ctx.fillStyle = debugColor ? 'rgb(255,0,255)' : 'rgb(60,60,60)';
                ctx.strokeStyle = debugColor ? 'rgb(0,255,255)' : 'rgb(0,0,0)';
                ctx.lineJoin = 'round';
                ctx.lineCap = 'round';
            }
            // Match the screen-space thickness of the adjacent road walls
            // (drawLayer uses lineWidth=20 in world units, so the LOW road's
            // wall reads as ~20·kLo screen pixels and the HIGH road's as
            // ~20·kHi). Without this the warp wall is a thin 4-pixel line
            // and the road walls meet it at a fat ~14-pixel terminus, which
            // visually reads as dark "blobs" sticking off the warp corners.
            // Average of the two factors → close enough match at both ends.
            ctx.lineWidth = 20 * (kLo + kHi) * 0.5;

            // Trapezoid as two triangles.
            ctx.beginPath();
            ctx.moveTo(s0[0], s0[1]);
            ctx.lineTo(s1[0], s1[1]);
            ctx.lineTo(s2[0], s2[1]);
            ctx.closePath();
            ctx.fill();
            ctx.beginPath();
            ctx.moveTo(s0[0], s0[1]);
            ctx.lineTo(s2[0], s2[1]);
            ctx.lineTo(s3[0], s3[1]);
            ctx.closePath();
            ctx.fill();

            // Walls = the two long edges along the road tangent: v0→v1 (+n
            // side) and v3→v2 (−n side). Drawn warped so they follow the
            // tilt rather than snapping to one layer's factor.
            ctx.beginPath();
            ctx.moveTo(s0[0], s0[1]);
            ctx.lineTo(s1[0], s1[1]);
            ctx.stroke();
            ctx.beginPath();
            ctx.moveTo(s3[0], s3[1]);
            ctx.lineTo(s2[0], s2[1]);
            ctx.stroke();

            // P087 — sample the SINGLE dedicated ramp lit canvas. Built
            // once at bake time from ALL lamps (no layer filter), masked
            // to the union of ramp polygons. One sample = one smooth
            // gradient, no double-counting that the previous dual-sample
            // had where chunks' per-layer canvases overlapped near the
            // seam (HI lamp baked into both lo + hi canvases → 2× light
            // in that strip → visible "3 disjoint light layers" on the
            // ramp surface). The unused litLo/litHi paths and the trail
            // canvas's hi-layer-filter still live in their original
            // places; this only changes the lit canvas the warp samples.
            if (litGLEnabled && litWR) {
                const uvsLit: [number, number][] = [
                    worldToUV(poly[0][0], poly[0][1], { x: litWR.x, y: litWR.y, w: litWR.w, h: litWR.h }),
                    worldToUV(poly[1][0], poly[1][1], { x: litWR.x, y: litWR.y, w: litWR.w, h: litWR.h }),
                    worldToUV(poly[2][0], poly[2][1], { x: litWR.x, y: litWR.y, w: litWR.w, h: litWR.h }),
                    worldToUV(poly[3][0], poly[3][1], { x: litWR.x, y: litWR.y, w: litWR.w, h: litWR.h }),
                ];
                const alphaIn = layerAlpha * nightStrength;
                const litRamp = track!.getRampLitCanvas();
                if (litRamp) {
                    litGL.setSourceFromCanvas(litRamp);
                    litGL.drawWarpQuad([s0, s1, s2, s3], uvsLit, alphaIn);
                    litGLTouched = true;
                }
            }

            // E22.3 — sample the LO layer's trail canvas through this
            // warp polygon and rasterise into the GL offscreen. Stamps
            // emitted while the car is inside the transition got rerouted
            // to `lo` by E22.1, so a single canvas-region sample covers
            // the whole ramp's trail.
            // E22.4 — screen-AABB cull + per-frame cap. Mirrors the
            // mountain-blob cull in compositeTrack (see line ~1755).
            if (glEnabled && glDrawn < MAX_GL_RAMPS_PER_FRAME) {
                const sMinX = Math.min(s0[0], s1[0], s2[0], s3[0]);
                const sMaxX = Math.max(s0[0], s1[0], s2[0], s3[0]);
                const sMinY = Math.min(s0[1], s1[1], s2[1], s3[1]);
                const sMaxY = Math.max(s0[1], s1[1], s2[1], s3[1]);
                const onScreen = sMaxX >= 0 && sMinX <= canvasW
                              && sMaxY >= 0 && sMinY <= canvasH;
                if (!onScreen) {
                    glCulled++;
                } else {
                    const trailsLo = this.s.trailsForLayerOrNull(lo);
                    if (trailsLo) {
                        let minX = poly[0][0], maxX = poly[0][0];
                        let minY = poly[0][1], maxY = poly[0][1];
                        for (let i = 1; i < poly.length; i++) {
                            const px = poly[i][0], py = poly[i][1];
                            if (px < minX) minX = px;
                            else if (px > maxX) maxX = px;
                            if (py < minY) minY = py;
                            else if (py > maxY) maxY = py;
                        }
                        const srcW = maxX - minX;
                        const srcH = maxY - minY;
                        if (srcW > 0 && srcH > 0) {
                            // E62.7 — one scratch canvas for every ramp and frame
                            // (was a new canvas per ramp per frame). Safe to share:
                            // setSourceFromCanvas uploads it before the next ramp
                            // overwrites it.
                            if (!this.trailRegionScratch) this.trailRegionScratch = document.createElement('canvas');
                            const region = trailsLo.extractRegionAsCanvas(minX, minY, srcW, srcH, this.trailRegionScratch);
                            if (region) {
                                const srcRect = { x: minX, y: minY, w: srcW, h: srcH };
                                const uvs: [number, number][] = [
                                    worldToUV(poly[0][0], poly[0][1], srcRect),
                                    worldToUV(poly[1][0], poly[1][1], srcRect),
                                    worldToUV(poly[2][0], poly[2][1], srcRect),
                                    worldToUV(poly[3][0], poly[3][1], srcRect),
                                ];
                                if (!glTouched) {
                                    gl.beginFrame();
                                    glTouched = true;
                                }
                                gl.setSourceFromCanvas(region);
                                gl.drawWarpQuad([s0, s1, s2, s3], uvs, layerAlpha);
                                glDrawn++;
                            }
                        }
                    }
                }
            } else if (glEnabled) {
                // Past the per-frame cap — count as culled.
                glCulled++;
            }
        }

        if (touchedAny) {
            // Composite the GL-rendered warp trails on top of the solid
            // grey warp fill. Still in the identity transform that the
            // first-ramp branch set up, so a direct drawImage at (0, 0)
            // lands on screen pixels.
            if (glTouched) {
                const prevAlpha = ctx.globalAlpha;
                ctx.globalAlpha = 1;
                ctx.drawImage(gl.getOutputCanvas(), 0, 0);
                ctx.globalAlpha = prevAlpha;
            }
            // P103 — match the FLAT road's lit composite (CompositeRenderer
            // ~509): 'screen' blend modulated by nightStrength. The old
            // 'lighter' (additive) overshot whenever multiple lamps' halos
            // overlapped on the ramp polygon, producing the brightest spot
            // on the entire map for no physical reason. 'screen' rolls off
            // toward white so overlapping halos still saturate gracefully,
            // matching what the road right next to the ramp does.
            if (litGLTouched) {
                const prevAlpha = ctx.globalAlpha;
                const prevOp = ctx.globalCompositeOperation;
                ctx.globalAlpha = nightStrength;
                ctx.globalCompositeOperation = 'screen';
                ctx.drawImage(litGL.getOutputCanvas(), 0, 0);
                ctx.globalCompositeOperation = prevOp;
                ctx.globalAlpha = prevAlpha;
            }
            // Restore the L-specific transform compositeTrack established
            // before this call — subsequent ring/trail painting depends on
            // it.
            ctx.restore();
        }
        if (debugOnGL) {
            this.s.frameCompStats.rampTrailGLMs += performance.now() - glT0;
            this.s.frameCompStats.rampTrailDrawn += glDrawn;
            this.s.frameCompStats.rampTrailCulled += glCulled;
        }
    }

}
