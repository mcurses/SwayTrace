/**
 * P084 v4 — assert NO flat-composite leak under the warped ramp.
 *
 * The bug: the per-layer lit canvas is composited at uniform layer-L
 * parallax, but the warped ramp surface uses MIXED kLo/kHi parallax
 * per vertex. The same world coord lands at different screen positions
 * in the two passes, so even after warp-sampling the lit canvas onto
 * the ramp, there can still be lit pixels from the flat composite
 * leaking into the screen area covered by the warped ramp.
 *
 * Detection strategy (uses two probe-only window flags wired into
 * WorldRenderer):
 *
 *   __SWAYTRACE_DISABLE_RAMP_WARP_LIGHT__ = true
 *     Skips the per-ramp warp lit pass in drawRampSurfaces.
 *   __SWAYTRACE_DISABLE_RAMP_CLIP__ = true
 *     Skips the screen-space ramp clip in the flat lit composite.
 *
 * Assertions:
 *   L0 — baseline: BOTH flags off (current code path). The composite
 *        at the warped ramp's screen center should be bright (warp
 *        sample paints there).
 *   L1 — disable warp ONLY: with the screen-space clip in place,
 *        the ramp screen center should be UNLIT (= unlit road
 *        baseline, ~130 lum). If it's lit, the clip failed and
 *        flat-composite light is leaking under the warped ramp.
 *   L2 — disable BOTH (warp + clip): the ramp screen center should
 *        be lit by the leaky flat composite — validates the test
 *        actually detects the bug it's checking for. Without this
 *        sanity check, L1 passing would be ambiguous (= "clip works"
 *        OR "no light reaches this area to begin with").
 *
 * Fixture: custom_rampeval. The ramp's screen-space leak band is
 * smallest where kLo / kHi is closest to 1; on ramp-eval the layers
 * are layers 0 and 2 with sizable parallax delta, so the bug is
 * detectable here even though it's visually subtle.
 */

import { writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';

const TRACK_ID = 'custom_rampeval';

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
        // Pick the first ramp + park camera at its centroid so the warped
        // ramp dominates the screen center.
        const t0 = transitions[0];
        const cx = t0.polygon.reduce((s, p) => s + p[0], 0) / t0.polygon.length;
        const cy = t0.polygon.reduce((s, p) => s + p[1], 0) / t0.polygon.length;
        const lo = Math.min(t0.fromLayer, t0.toLayer);
        const hi = Math.max(t0.fromLayer, t0.toLayer);

        a.setTimeOfDay(0);
        a.setLocalCarPose(cx, cy, hi, 0, 0, 0);
        a.setCameraTarget(cx, cy);
        for (let i = 0; i < 40; i++) a.renderOnce();
        // Sample 60 world units toward the hi corner along the ramp's
        // tangent — squarely inside the warped ramp's screen footprint
        // and away from the car body.
        const aMidX = (t0.polygon[0][0] + t0.polygon[3][0]) * 0.5;
        const aMidY = (t0.polygon[0][1] + t0.polygon[3][1]) * 0.5;
        const bMidX = (t0.polygon[1][0] + t0.polygon[2][0]) * 0.5;
        const bMidY = (t0.polygon[1][1] + t0.polygon[2][1]) * 0.5;
        const dx = bMidX - aMidX, dy = bMidY - aMidY;
        const tlen = Math.hypot(dx, dy) || 1;
        const tx = dx / tlen, ty = dy / tlen;
        const sx = cx + tx * 60;
        const sy = cy + ty * 60;

        const dbg = (window);
        const lumSum = (p) => (p?.r ?? 0) + (p?.g ?? 0) + (p?.b ?? 0);
        const asserts = [];

        async function settle() {
            // Re-pin car + camera every step so they don't drift between
            // probe stages. Sample 30 units before sx/sy along tangent
            // keeps the car off the sample pixel.
            for (let i = 0; i < 30; i++) {
                a.setLocalCarPose(cx, cy, hi, 0, 0, 0);
                a.setCameraTarget(cx + tx * 30, cy + ty * 30);
                a.renderOnce();
            }
        }

        // L0 — baseline (both stages active)
        delete dbg.__SWAYTRACE_DISABLE_RAMP_WARP_LIGHT__;
        delete dbg.__SWAYTRACE_DISABLE_RAMP_CLIP__;
        await settle();
        const baselinePx = a.samplePixelComposite(sx, sy);
        const baselineLum = lumSum(baselinePx);
        const baselineShot = a.dumpComposite();
        asserts.push({
            id: 'L0',
            description: 'baseline: composite at warped-ramp center is lit (warp pass works)',
            measured: { px: baselinePx, lum: baselineLum },
            threshold: { minLum: 145 },
            passed: baselineLum >= 145,
        });

        // L1 — disable warp, keep clip. Should be DARK (clip blocks leak).
        dbg.__SWAYTRACE_DISABLE_RAMP_WARP_LIGHT__ = true;
        delete dbg.__SWAYTRACE_DISABLE_RAMP_CLIP__;
        await settle();
        const noWarpPx = a.samplePixelComposite(sx, sy);
        const noWarpLum = lumSum(noWarpPx);
        const noWarpShot = a.dumpComposite();
        // Unlit road ~130 lum; allow some tolerance (+25 for car shadow
        // edges + ramp grey 60×3=180-ish). The point: NOT bake-bright.
        // Empirically the warp adds ~80 lum on top, so without warp the
        // composite at this pixel should drop substantially.
        asserts.push({
            id: 'L1',
            description: 'with warp disabled + clip enabled: composite at warped-ramp center is NOT lit (no leak)',
            measured: { px: noWarpPx, lum: noWarpLum, dropFromBaseline: baselineLum - noWarpLum },
            threshold: { minDropFromBaseline: 40 },
            passed: (baselineLum - noWarpLum) >= 40,
        });

        // L2 — disable both. Sanity: leak should now be visible.
        dbg.__SWAYTRACE_DISABLE_RAMP_WARP_LIGHT__ = true;
        dbg.__SWAYTRACE_DISABLE_RAMP_CLIP__ = true;
        await settle();
        const leakyPx = a.samplePixelComposite(sx, sy);
        const leakyLum = lumSum(leakyPx);
        const leakyShot = a.dumpComposite();
        asserts.push({
            id: 'L2',
            description: 'sanity: with warp AND clip disabled, the leak appears (proves test detects it)',
            measured: { px: leakyPx, lum: leakyLum, gainFromL1: leakyLum - noWarpLum },
            threshold: { minGainFromL1: 15 },
            passed: (leakyLum - noWarpLum) >= 15,
        });

        // Restore default flags
        delete dbg.__SWAYTRACE_DISABLE_RAMP_WARP_LIGHT__;
        delete dbg.__SWAYTRACE_DISABLE_RAMP_CLIP__;

        return {
            asserts,
            shots: {
                L0_baseline: baselineShot,
                L1_warpOff_clipOn: noWarpShot,
                L2_warpOff_clipOff: leakyShot,
            },
            diag: { ramp: { lo, hi, cx, cy }, sample: { sx, sy } },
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
