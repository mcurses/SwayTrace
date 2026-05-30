/**
 * E24.1 — auto-placed street lamps along a track's centerline.
 *
 * Lamps sit one layer above the road they border, alternate left/right
 * along the direction of travel, and inherit their layer from the
 * underlying centerline sample. They cast normal sun shadows during
 * the day (via the existing decoration shadow pipeline, story 24.2)
 * and emit point-light halos at night (via the WebGL2 PointLightGL
 * pass, stories 24.3 + 24.4).
 *
 * The placer is pure — no DOM, no localStorage — and re-runs whenever
 * Track's centerline is installed.
 */

export interface StreetLamp {
    x: number;
    y: number;
    /** Decoration-style: lamp draws over cars whose layer is strictly less. */
    layer: number;
    /** Height of the bulb above the lamp's layer plane (world units). */
    bulbHeight: number;
    /** Lit-cone radius on the receiver plane at the lamp's own layer. */
    radius: number;
    /** Bulb tint at night. CSS string. */
    colorCss: string;
}

export interface LampCenterline {
    samples: { x: number; y: number }[];
    widthSeries: number[];
    halfWidth: number;
    annotations: { layer: number }[];
}

export interface LampPlaceOpts {
    /** World units between lamps along the centerline. */
    spacing: number;
    /** Extra clearance past the road edge, world units. */
    edgeMargin?: number;
    /** Lamp bulb height in world units. */
    bulbHeight?: number;
    /** Lit-cone radius in world units. */
    radius?: number;
    /** Bulb colour. */
    colorCss?: string;
}

const DEFAULT_EDGE_MARGIN = 8;
const DEFAULT_BULB_HEIGHT = 28;
// P078 — radius was 180 (barely reached past the road edge). Bumped to
// 500 so the cone lights the whole road width AND spills onto the
// road one layer below (typical bridge case ~50 world units down).
const DEFAULT_RADIUS = 500;
const DEFAULT_COLOR = 'rgb(255, 220, 150)';

export function placeLampsAlongCenterline(
    centerline: LampCenterline,
    opts: LampPlaceOpts,
): StreetLamp[] {
    const { samples, widthSeries, halfWidth, annotations } = centerline;
    const n = samples.length;
    if (n < 2) return [];
    const spacing = opts.spacing;
    const edgeMargin = opts.edgeMargin ?? DEFAULT_EDGE_MARGIN;
    const bulbHeight = opts.bulbHeight ?? DEFAULT_BULB_HEIGHT;
    const radius = opts.radius ?? DEFAULT_RADIUS;
    const colorCss = opts.colorCss ?? DEFAULT_COLOR;

    // Build cumulative arc-length so we can step `spacing` units along
    // the polyline without trigonometric searching.
    const cum: number[] = new Array(n);
    cum[0] = 0;
    for (let i = 1; i < n; i++) {
        const dx = samples[i].x - samples[i - 1].x;
        const dy = samples[i].y - samples[i - 1].y;
        cum[i] = cum[i - 1] + Math.hypot(dx, dy);
    }
    const totalLen = cum[n - 1];
    if (totalLen <= 0) return [];

    const out: StreetLamp[] = [];
    let lampIdx = 0;
    // Place at arc = spacing, 2*spacing, … up to totalLen.
    for (let arc = spacing; arc <= totalLen + 1e-3; arc += spacing) {
        // Find the segment containing this arc value.
        let lo = 0, hi = n - 1;
        while (hi - lo > 1) {
            const mid = (lo + hi) >> 1;
            if (cum[mid] <= arc) lo = mid;
            else hi = mid;
        }
        const segLen = cum[hi] - cum[lo];
        const t = segLen > 0 ? (arc - cum[lo]) / segLen : 0;
        const ax = samples[lo].x, ay = samples[lo].y;
        const bx = samples[hi].x, by = samples[hi].y;
        const px = ax + (bx - ax) * t;
        const py = ay + (by - ay) * t;
        const dx = bx - ax, dy = by - ay;
        const segL = Math.hypot(dx, dy);
        if (segL <= 0) {
            lampIdx++;
            continue;
        }
        // Normal: left of travel direction is (-dy, dx)/L.
        const nx = -dy / segL;
        const ny = dx / segL;
        // Width at this segment: average the two endpoints' width multipliers.
        const wMul = (widthSeries[lo] + widthSeries[hi]) * 0.5;
        const localHalf = halfWidth * wMul;
        const offset = localHalf + edgeMargin;
        // Alternate sides per lamp. Side = +1 first lamp (left), -1 next, etc.
        const side = lampIdx % 2 === 0 ? +1 : -1;
        const lx = px + nx * offset * side;
        const ly = py + ny * offset * side;
        // Layer: use the higher of the two bracketing samples' annotations,
        // +1. This puts the lamp ABOVE the road segment it borders, and on
        // ramps picks the higher endpoint so the lamp doesn't end up
        // hidden under the bridge it's lighting.
        const ann = Math.max(annotations[lo]?.layer ?? 0, annotations[hi]?.layer ?? 0);
        out.push({
            x: lx,
            y: ly,
            layer: ann + 1,
            bulbHeight,
            radius,
            colorCss,
        });
        lampIdx++;
    }
    return out;
}
