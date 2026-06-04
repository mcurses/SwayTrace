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
    /**
     * The road layer the lamp's post stands on. Drives both:
     *   - physical bulb Z = `roadLayer * HEIGHT_PER_LAYER + bulbHeight`
     *     (used by lighting bake + per-frame shadow projection)
     *   - sprite z-order: the lamp post draws during the `roadLayer + 1`
     *     per-layer composite iteration so it sits visually atop its
     *     road surface and over same-layer cars.
     *
     * P100 — was `layer = roadLayer + 1` (sprite-z only). Renamed +
     * shifted by 1 so the same field can drive lighting math without a
     * `(layer - 1)` fixup at every use site.
     */
    roadLayer: number;
    /** Height of the bulb above the road plane (world units). */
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
    /**
     * E25.2 — optional checkpoints (`Checkpoint.a` / `.b` are the
     * inner / outer ring intersections, i.e. the actual road edges).
     * When present, the placer puts lamps on the kerb rather than
     * guessing from `halfWidth × widthSeries`. Fallback (none provided)
     * keeps the legacy centerline-offset math.
     */
    checkpoints?: ReadonlyArray<{ a: { x: number; y: number }; b: { x: number; y: number } }>;
}

export interface LampPlaceOpts {
    /** World units between lamps along the centerline. */
    spacing: number;
    /** Extra clearance past the road edge, world units. */
    edgeMargin?: number;
    /** Lamp bulb height in world units. */
    bulbHeight?: number;
    /**
     * P081 — Lit-cone radius factor relative to the local halfWidth.
     * Lamp sits at `halfWidth + edgeMargin` from the centerline, so the
     * far road edge is at `2 × halfWidth + edgeMargin` away. A factor of
     * 2.5 covers the full road with comfortable spill onto the
     * surrounding ground.
     */
    radiusFactor?: number;
    /** Bulb colour. */
    colorCss?: string;
}

const DEFAULT_EDGE_MARGIN = 8;
const DEFAULT_BULB_HEIGHT = 28;
// P082 — bumped factor 2.5 → 6 and added an absolute floor of 1000
// world units. Real tracks render the road MUCH wider than the
// centerline's `halfWidth` because per-segment `widthSeries`
// multipliers + the chunker's visible ribbon push the actual road
// border well past `halfWidth`. The floor catches narrow-centerline
// tracks where the proportional factor alone gives a too-small cone.
// E27 iteration — was 2.5 / 600. User saw 5 simultaneous car shadows
// because radius 1800 covered 5 neighbouring lamps. Realistic
// streetlights illuminate a small pool, not the whole road. Factor
// 0.5 of road width = ~360 world units for a 720-wide road; floor
// 200 keeps very narrow tracks visible. Adjacent lamps (spacing
// 1200) no longer overlap → focused "pool" feel.
const DEFAULT_RADIUS_FACTOR = 0.8;
const MIN_RADIUS = 200;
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
    const radiusFactor = opts.radiusFactor ?? DEFAULT_RADIUS_FACTOR;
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
    const checkpoints = centerline.checkpoints;
    // P109 — track which `(checkpointIdx, side)` endpoints have already been
    // consumed so two lamps can never land on the EXACT same `.a`/`.b`.
    // The naive `lampIdx % 2` alternation reuses the same side every two
    // lamps; on sparse-checkpoint tracks two arc-steps frequently share a
    // nearest checkpoint, which previously stacked two halos at one spot.
    const usedEdges = new Set<number>();
    const edgeKey = (cpIdx: number, sideBit: 0 | 1): number => cpIdx * 2 + sideBit;
    // P110 — also avoid placing two consecutive lamps on the SAME checkpoint
    // (which would land them at cp.a and cp.b, i.e. a perpendicular pair
    // facing each other across the road). Player wants left-right-left-right
    // staggered ALONG the arc, not paired across it.
    let lastCpIdx = -1;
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
        // Layer from the bracketing samples' annotations; +1 puts the
        // lamp above the road segment it borders. On ramps we pick the
        // higher endpoint so the lamp doesn't end up hidden under the
        // bridge it's lighting.
        const ann = Math.max(annotations[lo]?.layer ?? 0, annotations[hi]?.layer ?? 0);
        // Alternate sides per lamp.
        const side = lampIdx % 2 === 0 ? +1 : -1;

        let lx: number, ly: number, radius: number;

        if (checkpoints && checkpoints.length > 0) {
            // E25.2 — use checkpoints (their .a / .b are inner / outer
            // ring intersections, i.e. the actual road edges). P109 —
            // exclude (cpIdx, side) pairs already consumed by an earlier
            // lamp so we never stack two halos on the same point. P110 —
            // also exclude the PREVIOUS lamp's cp so adjacent lamps don't
            // pair up across the road (cp.a + cp.b at the same arc
            // position). Player wants L-R-L-R staggered along the road.
            const sideBit: 0 | 1 = side > 0 ? 0 : 1;
            let bestI = -1;
            let bestD2 = Infinity;
            for (let i = 0; i < checkpoints.length; i++) {
                if (i === lastCpIdx) continue;
                if (usedEdges.has(edgeKey(i, sideBit))) continue;
                const cp = checkpoints[i];
                const mx = (cp.a.x + cp.b.x) * 0.5;
                const my = (cp.a.y + cp.b.y) * 0.5;
                const d2 = (mx - px) * (mx - px) + (my - py) * (my - py);
                if (d2 < bestD2) {
                    bestD2 = d2;
                    bestI = i;
                }
            }
            if (bestI < 0) {
                // Constraints exhausted — fall back to any cp at this side
                // (still avoid duplicate endpoints), then to any cp at all.
                for (let i = 0; i < checkpoints.length; i++) {
                    if (usedEdges.has(edgeKey(i, sideBit))) continue;
                    const cp = checkpoints[i];
                    const mx = (cp.a.x + cp.b.x) * 0.5;
                    const my = (cp.a.y + cp.b.y) * 0.5;
                    const d2 = (mx - px) * (mx - px) + (my - py) * (my - py);
                    if (d2 < bestD2) {
                        bestD2 = d2;
                        bestI = i;
                    }
                }
            }
            if (bestI < 0) {
                for (let i = 0; i < checkpoints.length; i++) {
                    const cp = checkpoints[i];
                    const mx = (cp.a.x + cp.b.x) * 0.5;
                    const my = (cp.a.y + cp.b.y) * 0.5;
                    const d2 = (mx - px) * (mx - px) + (my - py) * (my - py);
                    if (d2 < bestD2) {
                        bestD2 = d2;
                        bestI = i;
                    }
                }
            }
            usedEdges.add(edgeKey(bestI, sideBit));
            lastCpIdx = bestI;
            const cp = checkpoints[bestI];
            const edge = side > 0 ? cp.a : cp.b;
            lx = edge.x;
            ly = edge.y;
            // Road width = checkpoint endpoint distance.
            const roadW = Math.hypot(cp.b.x - cp.a.x, cp.b.y - cp.a.y);
            // Radius covers the road with comfortable spill. radiusFactor
            // is now a multiplier on roadWidth; default 2.5 means halo
            // reaches ~2.5× the road width from the lamp position.
            radius = Math.max(MIN_RADIUS * 0.5, roadW * radiusFactor);
        } else {
            // Fallback: legacy centerline-offset math.
            const nx = -dy / segL;
            const ny = dx / segL;
            const wMul = (widthSeries[lo] + widthSeries[hi]) * 0.5;
            const localHalf = halfWidth * wMul;
            const offset = localHalf + edgeMargin;
            lx = px + nx * offset * side;
            ly = py + ny * offset * side;
            radius = Math.max(MIN_RADIUS, localHalf * radiusFactor);
        }

        out.push({
            x: lx,
            y: ly,
            roadLayer: ann,
            bulbHeight,
            radius,
            colorCss,
        });
        lampIdx++;
    }
    return out;
}
