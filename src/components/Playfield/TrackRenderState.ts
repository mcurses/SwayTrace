/**
 * Track render-side state — extracted from Track in E34.4.
 *
 * Owns:
 *  - Cached smooth Path2D for the legacy primary bounds + tuning.
 *  - Centerline samples / annotations / width metadata installed
 *    by the chunker.
 *  - Ramp polygon list installed by the chunker.
 *  - The road-grain renderer (perpendicular tick dashes) — it needs
 *    the centerline + width + the smoothPath all in one place.
 *
 * Pure render-side state — no collision dispatch lives here.
 */
import { SampleAnnotation } from '../../editor/LayerChunker';
import { drawCRSplinePath, drawCRSplineOpen, drawPolylineShape } from './PlayfieldUtils';
import { TrackLayerGeometry } from './TrackLayerGeometry';

// E17 — road grain tuning. Tweak here for global look adjustments.
const GRAIN_STRIDE = 1;                  // every Nth centerline sample
const GRAIN_DASH: [number, number] = [12, 7];
const GRAIN_LINE_WIDTH = 1.5;
const GRAIN_CENTER_ALPHA = 0.22;
const GRAIN_EDGE_ALPHA = 0.0;
// Slightly lighter than the road fill rgb(60,60,60) so ticks read as
// "highlight" rather than "shadow" against the road.
const GRAIN_RGB = '110,110,110';

// E18.4 — half the chunk wall stroke (lineWidth 20 in drawLayer) plus
// a couple units of slack. Used by buildCarvePolygon below.
const WALL_HALF_STROKE = 12;

/**
 * E18.4 — build the per-canvas carve quad for one ramp polygon.
 *
 * `poly` is the gameplay polygon emitted by buildSeamPolygon
 * (LayerChunker.ts): v0,v3 sit on the fromLayer side, v1,v2 on the
 * toLayer side. We extend the *opposite* side outward by `extension`
 * along the road tangent so the chunker's overlap stub on this canvas
 * (which always extends past the seam into the other layer's
 * direction) is fully carved out, while the visible warp — which uses
 * the original `poly` — never crosses into this canvas's legitimate
 * road area.
 *
 * `isFromCanvas = true` means we're carving the canvas for `fromLayer`,
 * so we push v1,v2 outward toward the toLayer side. Otherwise we push
 * v0,v3 toward the fromLayer side.
 */
export function buildCarvePolygon(poly: number[][], extension: number, isFromCanvas: boolean): number[][] {
    const aX = (poly[0][0] + poly[3][0]) * 0.5;
    const aY = (poly[0][1] + poly[3][1]) * 0.5;
    const bX = (poly[1][0] + poly[2][0]) * 0.5;
    const bY = (poly[1][1] + poly[2][1]) * 0.5;
    let tx = bX - aX;
    let ty = bY - aY;
    const tLen = Math.hypot(tx, ty);
    if (tLen === 0) return poly;
    tx /= tLen;
    ty /= tLen;
    const nx = -ty;
    const ny = tx;
    const dx = (isFromCanvas ? +1 : -1) * tx * extension;
    const dy = (isFromCanvas ? +1 : -1) * ty * extension;
    const nxPad = nx * WALL_HALF_STROKE;
    const nyPad = ny * WALL_HALF_STROKE;
    if (isFromCanvas) {
        return [
            [poly[0][0] + nxPad,      poly[0][1] + nyPad],
            [poly[1][0] + dx + nxPad, poly[1][1] + dy + nyPad],
            [poly[2][0] + dx - nxPad, poly[2][1] + dy - nyPad],
            [poly[3][0] - nxPad,      poly[3][1] - nyPad],
        ];
    }
    return [
        [poly[0][0] + dx + nxPad, poly[0][1] + dy + nyPad],
        [poly[1][0] + nxPad,      poly[1][1] + nyPad],
        [poly[2][0] - nxPad,      poly[2][1] - nyPad],
        [poly[3][0] + dx - nxPad, poly[3][1] + dy - nyPad],
    ];
}

export interface RampPolygon {
    polygon: number[][];
    fromLayer: number;
    toLayer: number;
    renderExtension: number;
}

export interface CenterlineForSpawn {
    samples: { x: number; y: number }[];
    widthSeries: number[];
    halfWidth: number;
}

export class TrackRenderState {
    // E12.2 — centerline samples (world units) + their bridgeOver / layer
    // annotations, captured at chunker run-time and forwarded by Game so
    // the runtime can ask "what layer am I heading into?" without
    // re-running the chunker per frame.
    centerlineSamples: { x: number; y: number }[] = [];
    centerlineAnnotations: SampleAnnotation[] = [];
    // E17 — width metadata for road grain. halfWidth in world units;
    // widthSeries is per-sample multipliers from EditorState's
    // widthProfile (so per-node widthScale survives into the grain).
    centerlineHalfWidth: number = 0;
    centerlineWidthSeries: number[] = [];
    // E18.4 — ramp metadata (world units). Each entry's `polygon` is a
    // 4-vertex quad (vertex order from buildSeamPolygon).
    rampPolygons: RampPolygon[] = [];

    // Smooth rendering cache for the legacy primary bounds.
    smoothPath: Path2D | null = null;
    smoothTension: number = 0.5;
    useSmoothRendering: boolean = true;

    setCenterline(samples: { x: number; y: number }[], annotations: SampleAnnotation[]): void {
        if (samples.length !== annotations.length) {
            throw new Error(`TrackRenderState.setCenterline: samples (${samples.length}) and annotations (${annotations.length}) length mismatch`);
        }
        this.centerlineSamples = samples;
        this.centerlineAnnotations = annotations;
    }

    setCenterlineWidths(halfWidthWorld: number, widthSeries: number[]): void {
        this.centerlineHalfWidth = halfWidthWorld;
        this.centerlineWidthSeries = widthSeries;
    }

    getCenterlineForSpawn(): CenterlineForSpawn {
        return {
            samples: this.centerlineSamples,
            widthSeries: this.centerlineWidthSeries,
            halfWidth: this.centerlineHalfWidth,
        };
    }

    setRampPolygons(ramps: RampPolygon[]): void {
        this.rampPolygons = ramps;
    }

    rebuildSmoothPath(boundaries: number[][][]): void {
        if (!boundaries || boundaries.length === 0) {
            this.smoothPath = null;
            return;
        }
        this.smoothPath = drawCRSplinePath(boundaries, 1, this.smoothTension);
    }

    setSmoothTension(t: number, boundaries: number[][][]): void {
        const clamped = Math.max(0, Math.min(1, t));
        if (clamped === this.smoothTension) return;
        this.smoothTension = clamped;
        this.rebuildSmoothPath(boundaries);
    }

    setUseSmoothRendering(use: boolean): void {
        this.useSmoothRendering = !!use;
    }

    /**
     * E17 — paint dense perpendicular dashed ticks on the road, one per
     * `GRAIN_STRIDE`-th centerline sample. Each tick spans the full road
     * width with a symmetric centre-bright gradient + dashed pattern so
     * it reads as a subtle directional anchor rather than a debug line.
     *
     * Clipped to this layer's road shape so ticks don't poke past the
     * walls. Silent no-op when centerline metadata isn't installed yet.
     */
    drawRoadGrain(
        ctx: CanvasRenderingContext2D,
        targetLayer: number,
        layerGeo: TrackLayerGeometry,
    ): void {
        if (this.centerlineSamples.length < 3) return;
        if (this.centerlineHalfWidth <= 0) return;

        const clipPath = new Path2D();
        let hasClip = false;
        if (targetLayer === 0 && !layerGeo.isPrimarySuppressed()) {
            if (this.useSmoothRendering && this.smoothPath) {
                clipPath.addPath(this.smoothPath);
                hasClip = true;
            }
        }
        const bounds = layerGeo.getBoundariesForRender();
        const layers = layerGeo.getLayerForRender();
        for (let i = 0; i < bounds.length; i++) {
            if ((layers[i] ?? 0) !== targetLayer) continue;
            clipPath.addPath(drawCRSplinePath(bounds[i], 1, this.smoothTension));
            hasClip = true;
        }
        if (!hasClip) return;

        ctx.save();
        ctx.clip(clipPath, 'evenodd');
        ctx.setLineDash(GRAIN_DASH);
        ctx.lineWidth = GRAIN_LINE_WIDTH;
        ctx.lineCap = 'butt';

        const samples = this.centerlineSamples;
        const annotations = this.centerlineAnnotations;
        const halfWidth = this.centerlineHalfWidth;
        const widths = this.centerlineWidthSeries;
        const N = samples.length;

        for (let i = 0; i < N; i += GRAIN_STRIDE) {
            if ((annotations[i]?.layer ?? 0) !== targetLayer) continue;

            const prev = samples[(i - 1 + N) % N];
            const next = samples[(i + 1) % N];
            let tx = next.x - prev.x;
            let ty = next.y - prev.y;
            const tLen = Math.hypot(tx, ty);
            if (tLen === 0) continue;
            tx /= tLen; ty /= tLen;

            const w = halfWidth * (widths[i] ?? 1);
            const nx = -ty, ny = tx;
            const p = samples[i];
            const ax = p.x + nx * w, ay = p.y + ny * w;
            const bx = p.x - nx * w, by = p.y - ny * w;

            const grad = ctx.createLinearGradient(ax, ay, bx, by);
            grad.addColorStop(0,   `rgba(${GRAIN_RGB},${GRAIN_EDGE_ALPHA})`);
            grad.addColorStop(0.5, `rgba(${GRAIN_RGB},${GRAIN_CENTER_ALPHA})`);
            grad.addColorStop(1,   `rgba(${GRAIN_RGB},${GRAIN_EDGE_ALPHA})`);
            ctx.strokeStyle = grad;

            ctx.beginPath();
            ctx.moveTo(ax, ay);
            ctx.lineTo(bx, by);
            ctx.stroke();
        }

        ctx.setLineDash([]);
        ctx.restore();
    }

    /**
     * E11.1 — Render ONLY chunks belonging to `targetLayer` (plus the
     * legacy primary bounds, but only when targetLayer === 0 and primary
     * isn't suppressed). Each target layer can then live on its own
     * offscreen canvas and be composited with per-layer alpha.
     */
    drawLayer(
        ctx: CanvasRenderingContext2D,
        targetLayer: number,
        boundaries: number[][][],
        layerGeo: TrackLayerGeometry,
    ): void {
        ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
        ctx.fillStyle = 'rgb(60,60,60)';
        ctx.strokeStyle = 'rgb(0,0,0)';
        ctx.lineWidth = 20;
        ctx.lineJoin = 'round';
        ctx.lineCap = 'round';

        const bounds = layerGeo.getBoundariesForRender();
        const layers = layerGeo.getLayerForRender();
        const strokesArr = layerGeo.getStrokesForRender();
        const primarySuppressed = layerGeo.isPrimarySuppressed();

        // Pass 1 — fills (no clipping; fill extends under higher bridges
        // so the lower road is visible when the bridge fades on approach).
        if (targetLayer === 0 && !primarySuppressed) {
            if (this.useSmoothRendering && this.smoothPath) {
                ctx.fill(this.smoothPath, 'evenodd');
            } else {
                drawPolylineShape(ctx, boundaries, 1);
            }
        }
        for (let i = 0; i < bounds.length; i++) {
            if ((layers[i] ?? 0) !== targetLayer) continue;
            const path = drawCRSplinePath(bounds[i], 1, this.smoothTension);
            ctx.fill(path, 'evenodd');
        }

        // E17 — road grain (below walls so wall strokes stay crisp).
        this.drawRoadGrain(ctx, targetLayer, layerGeo);

        // Pass 2 — walls, clipped to the area NOT covered by any HIGHER
        // layer's chunk (so a layer-0 wall passing under a layer-1 bridge
        // doesn't cross the bridge's own wall at the X intersection).
        const higherPaths: Path2D[] = [];
        for (let i = 0; i < bounds.length; i++) {
            if ((layers[i] ?? 0) <= targetLayer) continue;
            higherPaths.push(drawCRSplinePath(bounds[i], 1, this.smoothTension));
        }
        if (higherPaths.length > 0) {
            ctx.save();
            const clipPath = new Path2D();
            clipPath.rect(0, 0, ctx.canvas.width, ctx.canvas.height);
            for (const p of higherPaths) clipPath.addPath(p);
            ctx.clip(clipPath, 'evenodd');
        }

        if (targetLayer === 0 && !primarySuppressed) {
            if (this.useSmoothRendering && this.smoothPath) {
                ctx.stroke(this.smoothPath);
            }
        }
        for (let i = 0; i < bounds.length; i++) {
            if ((layers[i] ?? 0) !== targetLayer) continue;
            const strokes = strokesArr[i];
            if (strokes) {
                for (const line of strokes) {
                    ctx.stroke(drawCRSplineOpen(line, 1, this.smoothTension));
                }
            } else {
                const path = drawCRSplinePath(bounds[i], 1, this.smoothTension);
                ctx.stroke(path);
            }
        }

        if (higherPaths.length > 0) ctx.restore();

        // E18.4 — carve each ramp out of this layer's canvas.
        if (this.rampPolygons.length > 0) {
            ctx.save();
            ctx.globalCompositeOperation = 'destination-out';
            ctx.fillStyle = '#000';
            for (const ramp of this.rampPolygons) {
                const poly = ramp.polygon;
                if (poly.length < 4) continue;
                const isFromCanvas = ramp.fromLayer === targetLayer;
                const isToCanvas = ramp.toLayer === targetLayer;
                if (!isFromCanvas && !isToCanvas) continue;
                const carve = buildCarvePolygon(poly, ramp.renderExtension, isFromCanvas);
                ctx.beginPath();
                ctx.moveTo(carve[0][0], carve[0][1]);
                for (let i = 1; i < carve.length; i++) ctx.lineTo(carve[i][0], carve[i][1]);
                ctx.closePath();
                ctx.fill();
            }
            ctx.restore();
        }
    }

    /**
     * Single-canvas legacy renderer (no per-layer split). Still used by
     * a couple of test fixtures + Track.setBounds for the initial paint.
     */
    draw(
        ctx: CanvasRenderingContext2D,
        boundaries: number[][][],
        layerGeo: TrackLayerGeometry,
    ): void {
        ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
        ctx.fillStyle = 'rgb(60,60,60)';
        ctx.strokeStyle = 'rgb(0,0,0)';
        ctx.lineWidth = 20;
        ctx.lineJoin = 'round';
        ctx.lineCap = 'round';

        if (!layerGeo.isPrimarySuppressed()) {
            if (this.useSmoothRendering && this.smoothPath) {
                ctx.fill(this.smoothPath, 'evenodd');
                ctx.stroke(this.smoothPath);
            } else {
                drawPolylineShape(ctx, boundaries, 1);
            }
        }

        // E07.2 / fig-8 fix: per-layer regions paint atop the primary,
        // bottom-up. Layer>0 chunks get a soft offset drop shadow so
        // bridges visibly sit above the lobe at crossings (P016).
        const bounds = layerGeo.getBoundariesForRender();
        const layersArr = layerGeo.getLayerForRender();
        const strokesArr = layerGeo.getStrokesForRender();
        const baseFill = 'rgb(60,60,60)';
        const shadowOffset = 14;
        for (let i = 0; i < bounds.length; i++) {
            const layer = layersArr[i] ?? 0;
            const path = drawCRSplinePath(bounds[i], 1, this.smoothTension);
            if (layer > 0) {
                ctx.save();
                ctx.translate(shadowOffset, shadowOffset);
                ctx.fillStyle = 'rgba(0,0,0,0.45)';
                ctx.fill(path, 'evenodd');
                ctx.restore();
            }
            ctx.fillStyle = baseFill;
            ctx.fill(path, 'evenodd');
        }
        for (let i = 0; i < bounds.length; i++) {
            const strokes = strokesArr[i];
            if (strokes) {
                for (const line of strokes) {
                    ctx.stroke(drawCRSplineOpen(line, 1, this.smoothTension));
                }
            } else {
                const path = drawCRSplinePath(bounds[i], 1, this.smoothTension);
                ctx.stroke(path);
            }
        }
    }
}
