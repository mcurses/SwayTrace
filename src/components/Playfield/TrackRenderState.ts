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
import { drawCRSplinePath } from './PlayfieldUtils';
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
}
