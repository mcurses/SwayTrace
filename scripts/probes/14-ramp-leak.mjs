/**
 * P084 v6 — detect "overlapping light planes" by scanning a line across
 * the ramp and analyzing the lit-pixel footprint vs the warped polygon's
 * screen footprint.
 *
 * Bug shape: at midnight, the flat lit composite for layer hi paints the
 * lit-hi-canvas at UNIFORM k_hi parallax. The ramp's warp pass paints
 * the lit ramp surface at MIXED kLo/kHi parallax. The two passes land
 * at DIFFERENT screen positions for the same world coords inside the
 * ramp polygon area. If the per-pass clip in compositeTrack doesn't
 * exactly remove the flat composite's contribution where the warp paints,
 * you see a "double" or "offset" light sheet.
 *
 * R1 — baseline at the warped polygon's screen center: lit (warp works).
 * R2 — leak-strip scan: walk along the ramp's tangent in WORLD space,
 *      from before the lo edge to past the hi edge. For each world coord
 *      compare lit pixels at TWO screen projections of the same world
 *      coord: (a) warped projection (using kFor per-vertex interpolation),
 *      (b) flat projection at uniform k_hi. The two should not BOTH be
 *      brightly lit at the same world coord — that's the "two overlapping
 *      planes" the user reports.
 * R3 — sanity: with the clip disabled, the gap luminance MUST increase
 *      so we know the assertion can detect a regression.
 */

import { writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';

// User's actual "New Track" (P086 followup) — the only fixture that
// reproduces the visible "warp surface detached from road" bug.
const TRACK_ID = 'custom_agmsieqs7';

export async function run({ page, outDir }) {
    const subdir = path.join(outDir, 'ramp-leak');
    await mkdir(subdir, { recursive: true });

    const result = await page.evaluate(async (args) => {
        const a = window.__SWAYTRACE_AGENT__;
        const g = a.game;
        g.loadTrack(args.trackId);
        a.enterPlayMode();
        for (let i = 0; i < 30; i++) a.renderOnce();
        a.rebakeLighting();
        for (let i = 0; i < 30; i++) a.renderOnce();

        const lt = g['layerTransitions'];
        const transitions = lt?.getTransitions?.() ?? [];
        if (transitions.length === 0) {
            return { error: 'no transitions in fixture', asserts: [] };
        }
        // Dump every transition's centroid so we know what the fixture
        // has and which one is being probed.
        const allTransitions = transitions.map(tr => {
            const cx = tr.polygon.reduce((s, p) => s + p[0], 0) / tr.polygon.length;
            const cy = tr.polygon.reduce((s, p) => s + p[1], 0) / tr.polygon.length;
            return { fromLayer: tr.fromLayer, toLayer: tr.toLayer, cx, cy };
        });
        // Pick the steepest ramp (largest layer delta); among ties pick
        // the first. The probe will dump per-transition overview shots
        // when there are multiple ramps to disambiguate which one the
        // user is looking at.
        let t0 = transitions[0];
        let bestDelta = Math.abs(t0.fromLayer - t0.toLayer);
        for (const tr of transitions) {
            const d = Math.abs(tr.fromLayer - tr.toLayer);
            if (d > bestDelta) { bestDelta = d; t0 = tr; }
        }
        const cx = t0.polygon.reduce((s, p) => s + p[0], 0) / t0.polygon.length;
        const cy = t0.polygon.reduce((s, p) => s + p[1], 0) / t0.polygon.length;
        const lo = Math.min(t0.fromLayer, t0.toLayer);
        const hi = Math.max(t0.fromLayer, t0.toLayer);

        a.setTimeOfDay(0);
        a.setLocalCarPose(cx, cy, hi, 0, 0, 0);
        // Park the camera so the warped ramp sits comfortably in the
        // center of the screen and we have leak-strip room on both sides.
        const aMidX = (t0.polygon[0][0] + t0.polygon[3][0]) * 0.5;
        const aMidY = (t0.polygon[0][1] + t0.polygon[3][1]) * 0.5;
        const bMidX = (t0.polygon[1][0] + t0.polygon[2][0]) * 0.5;
        const bMidY = (t0.polygon[1][1] + t0.polygon[2][1]) * 0.5;
        const dx = bMidX - aMidX, dy = bMidY - aMidY;
        const tlen = Math.hypot(dx, dy) || 1;
        const tx = dx / tlen, ty = dy / tlen;
        a.setCameraTarget(cx + tx * 30, cy + ty * 30);
        for (let i = 0; i < 40; i++) a.renderOnce();

        const dbg = (window);
        const asserts = [];
        const lumSum = (p) => (p?.r ?? 0) + (p?.g ?? 0) + (p?.b ?? 0);

        function repin() {
            for (let i = 0; i < 20; i++) {
                a.setLocalCarPose(cx, cy, hi, 0, 0, 0);
                a.setCameraTarget(cx + tx * 30, cy + ty * 30);
                a.renderOnce();
            }
        }

        // Build a polygon-in-screen-space test.
        function projectPoly(layer, poly) {
            return poly.map(p => {
                const s = a.worldToScreenForLayer(layer, p[0], p[1]);
                return [s.sx, s.sy];
            });
        }
        function projectWarpPoly(poly) {
            // v0/v3 on fromLayer side, v1/v2 on toLayer side.
            const fromLayer = t0.fromLayer;
            const toLayer = t0.toLayer;
            return poly.map((p, idx) => {
                const isFromSide = (idx === 0 || idx === 3);
                const layer = isFromSide ? fromLayer : toLayer;
                const s = a.worldToScreenForLayer(layer, p[0], p[1]);
                return [s.sx, s.sy];
            });
        }
        function pointInPoly(x, y, poly) {
            let inside = false;
            for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
                const xi = poly[i][0], yi = poly[i][1];
                const xj = poly[j][0], yj = poly[j][1];
                const intersect = ((yi > y) !== (yj > y)) &&
                    (x < (xj - xi) * (y - yi) / (yj - yi || 1e-9) + xi);
                if (intersect) inside = !inside;
            }
            return inside;
        }

        // R1 — baseline at warped polygon centroid screen position.
        delete dbg.__SWAYTRACE_DISABLE_RAMP_WARP_LIGHT__;
        delete dbg.__SWAYTRACE_DISABLE_RAMP_CLIP__;
        repin();
        const warpPolyScr = projectWarpPoly(t0.polygon);
        const cxScr = warpPolyScr.reduce((s, p) => s + p[0], 0) / 4;
        const cyScr = warpPolyScr.reduce((s, p) => s + p[1], 0) / 4;
        const baselinePx = a.samplePixelScreen(cxScr, cyScr);
        const baselineLum = lumSum(baselinePx);
        const baselineShot = a.dumpComposite();
        asserts.push({
            id: 'R1',
            description: 'warped polygon center is lit at midnight (warp pass works)',
            measured: { px: baselinePx, lum: baselineLum, screen: { sx: cxScr.toFixed(1), sy: cyScr.toFixed(1) } },
            threshold: { minLum: 140 },
            passed: baselineLum >= 140,
        });

        // R2 — leak-strip scan. For each world coord along the ramp
        // tangent, compare the warped screen position vs the flat-hi
        // projected screen position. If BOTH are lit substantially,
        // it's the bug.
        // Walk from before lo edge to past hi edge, in WORLD units.
        const samples = [];
        const warpPolyHi = projectPoly(hi, t0.polygon); // = uniform k_hi polygon
        const warpPolyLo = projectPoly(lo, t0.polygon); // = uniform k_lo polygon
        // Sweep world coords from lo edge to hi edge, spanning whole ramp.
        const W_lo_mid = [(t0.polygon[0][0] + t0.polygon[3][0]) * 0.5, (t0.polygon[0][1] + t0.polygon[3][1]) * 0.5];
        const W_hi_mid = [(t0.polygon[1][0] + t0.polygon[2][0]) * 0.5, (t0.polygon[1][1] + t0.polygon[2][1]) * 0.5];
        const STEPS = 40;
        for (let i = 0; i <= STEPS; i++) {
            const f = i / STEPS;
            const W = [
                W_lo_mid[0] + f * (W_hi_mid[0] - W_lo_mid[0]),
                W_lo_mid[1] + f * (W_hi_mid[1] - W_lo_mid[1]),
            ];
            const sHi = a.worldToScreenForLayer(hi, W[0], W[1]);
            const sLo = a.worldToScreenForLayer(lo, W[0], W[1]);
            // Warped screen pos at this world coord = bilinear interp
            // of warpPolyScr vertices. v0/v3 are lo-side (f=0), v1/v2
            // are hi-side (f=1). Lateral (across normal) midpoint.
            const sxWarp = (1 - f) * (warpPolyScr[0][0] + warpPolyScr[3][0]) * 0.5 + f * (warpPolyScr[1][0] + warpPolyScr[2][0]) * 0.5;
            const syWarp = (1 - f) * (warpPolyScr[0][1] + warpPolyScr[3][1]) * 0.5 + f * (warpPolyScr[1][1] + warpPolyScr[2][1]) * 0.5;

            const pxWarp = a.samplePixelScreen(sxWarp, syWarp);
            const pxHi = a.samplePixelScreen(sHi.sx, sHi.sy);
            const pxLo = a.samplePixelScreen(sLo.sx, sLo.sy);
            samples.push({
                f: +f.toFixed(3),
                W: [+W[0].toFixed(1), +W[1].toFixed(1)],
                warp: { sx: +sxWarp.toFixed(1), sy: +syWarp.toFixed(1), lum: lumSum(pxWarp) },
                flatHi: { sx: +sHi.sx.toFixed(1), sy: +sHi.sy.toFixed(1), lum: lumSum(pxHi) },
                flatLo: { sx: +sLo.sx.toFixed(1), sy: +sLo.sy.toFixed(1), lum: lumSum(pxLo) },
            });
        }
        // Detect bug: at the SAME world coord, BOTH the warped projection
        // AND a flat projection at a DIFFERENT screen position are bright,
        // AND they're geographically apart on screen (so they read as two
        // sheets, not one). For each sample compute the offset distance
        // between warped and flat-hi screen positions; only count samples
        // where offset > 15px (so we're really looking at two distinct
        // areas on screen).
        // Baseline (unlit road at midnight) measures ~130 lum from the
        // 'screen' blend over rgb(60,60,60). "Lit" means clearly above
        // that — pick 170 which is the R1 warp-center lum (the warp's
        // ambient contribution) so we only count strongly-lit overlaps.
        const LIT_THRESHOLD = 170;
        // The real bug: the flat-hi-projected screen position is OUTSIDE
        // the warped polygon, AND it shows lit pixels there. That's the
        // "second sheet" the user sees. If the flat-hi sample lands
        // INSIDE the warp polygon, we're just resampling the warp output
        // — not a leak.
        let leakyCount = 0;
        let maxLeakLum = 0;
        const leakSamples = [];
        for (const s of samples) {
            const flatHiInsideWarp = pointInPoly(s.flatHi.sx, s.flatHi.sy, warpPolyScr);
            if (flatHiInsideWarp) continue;
            if (s.flatHi.lum >= LIT_THRESHOLD) {
                leakyCount++;
                maxLeakLum = Math.max(maxLeakLum, s.flatHi.lum);
                if (leakSamples.length < 8) leakSamples.push({
                    f: s.f, W: s.W, flatHi: s.flatHi,
                });
            }
        }
        asserts.push({
            id: 'R2',
            description: 'no flat-composite leak outside warped polygon — flat-hi screen positions that fall OUTSIDE the warped polygon must NOT be lit (they would otherwise read as a "second sheet" of light next to the warped ramp)',
            measured: { leakyCount, maxLeakLum, leakSamples, sampleSummary: samples.slice(0, 5).concat(samples.slice(-5)) },
            threshold: { maxLeakyCount: 2 },
            passed: leakyCount <= 2,
        });

        // R2b — DIAGNOSTIC: disable just the warp LIGHT pass (the ramp
        // surface itself still paints grey via drawRampSurfaces). Shows
        // where the warp polygon sits ON the road relative to the chunk
        // boundaries.
        dbg.__SWAYTRACE_DISABLE_RAMP_WARP_LIGHT__ = true;
        delete dbg.__SWAYTRACE_DISABLE_RAMP_CLIP__;
        repin();
        const warpOffShot = a.dumpComposite();
        delete dbg.__SWAYTRACE_DISABLE_RAMP_WARP_LIGHT__;

        // R2c — DIAGNOSTIC: turn time-of-day to NOON so night lighting
        // is off; we can see the ramp surface + road chunks in their
        // basic grey colors and see whether they actually connect.
        a.setTimeOfDay(0.5);
        repin();
        const noonShot = a.dumpComposite();
        a.setTimeOfDay(0);
        repin();

        // R2d — DIAGNOSTIC: midnight with the CARVE DISABLED via the
        // probe flag. Should show if my carve is creating dark voids
        // that aren't covered by the warp.
        dbg.__SWAYTRACE_DISABLE_RAMP_CLIP__ = true;
        repin();
        const carveOffShot = a.dumpComposite();
        delete dbg.__SWAYTRACE_DISABLE_RAMP_CLIP__;
        repin();

        // R3 — sanity: with the ramp-carve OFF (probe-only flag routes
        // the flat composite back to the un-carved lit canvas), the
        // composite at flat-hi screen positions OUTSIDE the warped
        // polygon should become brighter than the same positions WITH
        // carve. Sample the same scan-line under both modes and compare
        // sum-of-luminance. Carve must reduce brightness — that's how we
        // know the carve is doing something.
        const luminWithCarve = samples
            .filter(s => !pointInPoly(s.flatHi.sx, s.flatHi.sy, warpPolyScr))
            .reduce((acc, s) => acc + s.flatHi.lum, 0);

        dbg.__SWAYTRACE_DISABLE_RAMP_CLIP__ = true;
        repin();
        const samplesNoClip = [];
        for (let i = 0; i <= STEPS; i++) {
            const f = i / STEPS;
            const W = [
                W_lo_mid[0] + f * (W_hi_mid[0] - W_lo_mid[0]),
                W_lo_mid[1] + f * (W_hi_mid[1] - W_lo_mid[1]),
            ];
            const sHi = a.worldToScreenForLayer(hi, W[0], W[1]);
            const pxHi = a.samplePixelScreen(sHi.sx, sHi.sy);
            const inside = pointInPoly(sHi.sx, sHi.sy, warpPolyScr);
            samplesNoClip.push({
                f: +f.toFixed(3),
                flatHiSx: +sHi.sx.toFixed(1),
                flatHiLum: lumSum(pxHi),
                flatHiInsideWarp: inside,
            });
        }
        const luminWithoutCarve = samplesNoClip
            .filter(s => !s.flatHiInsideWarp)
            .reduce((acc, s) => acc + s.flatHiLum, 0);
        const carveReduction = luminWithoutCarve - luminWithCarve;
        const noClipShot = a.dumpComposite();
        asserts.push({
            id: 'R3',
            description: 'sanity: ramp-carve at bake time visibly reduces the flat-composite leak. With the carve disabled, sum-of-luminance across the flat-hi scan (outside the warped polygon) must be measurably higher.',
            measured: {
                luminWithCarve,
                luminWithoutCarve,
                carveReduction,
                samplesNoClipPreview: samplesNoClip.slice(0, 5).concat(samplesNoClip.slice(-5)),
            },
            threshold: { minReduction: 20 },
            passed: carveReduction >= 20,
        });

        // Restore default flags
        delete dbg.__SWAYTRACE_DISABLE_RAMP_WARP_LIGHT__;
        delete dbg.__SWAYTRACE_DISABLE_RAMP_CLIP__;

        // R-extra: dump a screenshot for EACH transition at midnight so
        // the user can disambiguate which ramp they're looking at.
        const perRampShots = {};
        for (let ri = 0; ri < transitions.length; ri++) {
            const tr = transitions[ri];
            const cxR = tr.polygon.reduce((s, p) => s + p[0], 0) / tr.polygon.length;
            const cyR = tr.polygon.reduce((s, p) => s + p[1], 0) / tr.polygon.length;
            const hiR = Math.max(tr.fromLayer, tr.toLayer);
            const aMidXR = (tr.polygon[0][0] + tr.polygon[3][0]) * 0.5;
            const aMidYR = (tr.polygon[0][1] + tr.polygon[3][1]) * 0.5;
            const bMidXR = (tr.polygon[1][0] + tr.polygon[2][0]) * 0.5;
            const bMidYR = (tr.polygon[1][1] + tr.polygon[2][1]) * 0.5;
            const dxR = bMidXR - aMidXR, dyR = bMidYR - aMidYR;
            const tlenR = Math.hypot(dxR, dyR) || 1;
            const txR = dxR / tlenR, tyR = dyR / tlenR;
            // Park the car on the LO chunk just BEFORE the ramp (so we
            // get the user's perspective: looking at the ramp from
            // below it).
            const carX = aMidXR - txR * 60;
            const carY = aMidYR - tyR * 60;
            a.setLocalCarPose(carX, carY, Math.min(tr.fromLayer, tr.toLayer), Math.atan2(tyR, txR), 0, 0);
            a.setCameraTarget(aMidXR, aMidYR);
            for (let i = 0; i < 30; i++) a.renderOnce();
            perRampShots[`ramp${ri}_lo${Math.min(tr.fromLayer, tr.toLayer)}_hi${hiR}`] = a.dumpComposite();
        }

        return {
            asserts,
            shots: {
                R1_baseline: baselineShot,
                R2b_warpOff_clipOn: warpOffShot,
                R2c_noon: noonShot,
                R2d_midnight_carveOff: carveOffShot,
                R3_clipOff: noClipShot,
                ...perRampShots,
            },
            diag: {
                ramp: { lo, hi, cx, cy, fromLayer: t0.fromLayer, toLayer: t0.toLayer },
                warpPolyScreen: warpPolyScr.map(p => [+p[0].toFixed(1), +p[1].toFixed(1)]),
                flatHiPolyScreen: warpPolyHi.map(p => [+p[0].toFixed(1), +p[1].toFixed(1)]),
                flatLoPolyScreen: warpPolyLo.map(p => [+p[0].toFixed(1), +p[1].toFixed(1)]),
                samples,
            },
        };
    }, { trackId: TRACK_ID });

    if (result.error) {
        return { pass: false, message: result.error };
    }
    const fs = await import('node:fs/promises');
    for (const [name, dataUrl] of Object.entries(result.shots ?? {})) {
        if (!dataUrl) continue;
        const b64 = String(dataUrl).replace(/^data:image\/png;base64,/, '');
        await fs.writeFile(path.join(subdir, `${name}.png`), Buffer.from(b64, 'base64'));
    }
    await writeFile(path.join(subdir, 'diag.json'), JSON.stringify(result.diag, null, 2));
    await writeFile(path.join(subdir, 'checklist.json'), JSON.stringify(result.asserts, null, 2));

    const passed = result.asserts.filter(x => x.passed).length;
    const failed = result.asserts.length - passed;
    const failedIds = result.asserts.filter(x => !x.passed).map(x => x.id).join(', ');
    return {
        pass: failed === 0,
        message: failed === 0
            ? `${passed}/${result.asserts.length} assertions passed`
            : `${failed}/${result.asserts.length} FAILED — [${failedIds}] — see ${path.join(subdir, 'checklist.json')}`,
    };
}
