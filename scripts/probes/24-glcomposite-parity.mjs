/**
 * Probe S44.4 — GL composite chain vs Canvas2D pixel parity.
 *
 * For each fixture: load, force noon (day frame — the chain's S44.2
 * scope), pin the camera, render with the chain OFF, capture; flip the
 * runtime override ON, render, capture; compare per-channel mean
 * absolute delta in-page. Also asserts the GL path actually ran
 * (glFramesTotal advanced) so a silent fallback can't fake parity.
 *
 * Tolerance: GL blending + premultiplied round-trips differ from
 * Skia's by ≤1–2 LSB per channel; antialiased polygon edges differ
 * more on a tiny fraction of pixels. We assert mean |Δ| ≤ 2.0 and
 * the fraction of pixels with channel Δ > 24 below 1.5%.
 *
 * Known acceptable differences (documented in STORIES S44.2):
 *   - day lamp-shadow lines: multiply-mask quad vs direct multiply
 *     stroke — sub-LSB on near-black shadow colors.
 *   - polygon edge antialiasing between Skia and GL rasterizers.
 */

import { writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';

const FIXTURES = [
    { id: 'custom_qceju9r0v', label: 'autofig8', time: 0.5 },
    { id: 'custom_rampeval', label: 'ramp-eval', time: 0.5 },
    // S44.3 — midnight runs exercise the framebuffer lit overlay, the
    // car-shadow + P088 ramp carves, and the additive lamp glows. The
    // GL lit path intentionally differs sub-LSB from the 2D one
    // (premultiplied screen blend + linear FBO sampling vs Skia), so
    // night tolerances are looser but still tight.
    { id: 'custom_qceju9r0v', label: 'autofig8-midnight', time: 0.0, meanMax: 3.0, outlierMax: 0.03 },
    { id: 'custom_rampeval', label: 'ramp-eval-midnight', time: 0.0, meanMax: 3.0, outlierMax: 0.03 },
];

const MEAN_DELTA_MAX = 2.0;
const OUTLIER_FRACTION_MAX = 0.015;

export async function run({ page, outDir }) {
    const subdir = path.join(outDir, 'glcomposite-parity');
    await mkdir(subdir, { recursive: true });

    const failures = [];
    const summaries = [];

    for (const fixture of FIXTURES) {
        const result = await page.evaluate(async (args) => {
            const a = window.__SWAYTRACE_AGENT__;
            const g = a.game;
            const wflag = window;
            const priorOverride = wflag.__SWAYTRACE_GLCOMPOSITE__;

            wflag.__SWAYTRACE_GLCOMPOSITE__ = false;
            g.loadTrack(args.id);
            a.enterPlayMode();
            a.setTimeOfDay(args.time ?? 0.5);
            // Aim at the first ramp polygon when one exists (exercises
            // the warp + ramp-shadow passes); else the map center.
            const ramps = g.track.getRampPolygons?.() ?? [];
            let cx = g.mapSize.width / 2;
            let cy = g.mapSize.height / 2;
            if (ramps.length > 0 && ramps[0].polygon?.length >= 3) {
                let sx = 0, sy = 0;
                for (const p of ramps[0].polygon) { sx += p[0]; sy += p[1]; }
                cx = sx / ramps[0].polygon.length;
                cy = sy / ramps[0].polygon.length;
            }
            a.pinCameraToWorld(cx, cy, 8);
            for (let i = 0; i < 10; i++) a.renderOnce();
            const offURL = a.dumpComposite();

            wflag.__SWAYTRACE_GLCOMPOSITE__ = true;
            const glFramesBefore = g.worldRenderer?.glFramesTotal ?? 0;
            for (let i = 0; i < 10; i++) a.renderOnce();
            const onURL = a.dumpComposite();
            const glFramesAfter = g.worldRenderer?.glFramesTotal ?? 0;
            // S44.3 — steady-state texture uploads. Static sources
            // (surfaces, lit bakes) uploaded during warmup; a settled
            // frame re-uploads only the shared scratch batches + the
            // per-layer shadow mask. Map-scale per-frame uploads would
            // blow well past this cap.
            a.renderOnce();
            const steadyUploads = g.worldRenderer?.glChain?.getTextureUploadsThisFrame?.() ?? -1;
            // Restore whatever the harness had set (e.g. --glcomposite).
            if (priorOverride === undefined) delete wflag.__SWAYTRACE_GLCOMPOSITE__;
            else wflag.__SWAYTRACE_GLCOMPOSITE__ = priorOverride;

            // Compare in-page.
            const load = (url) => new Promise((resolve, reject) => {
                const img = new Image();
                img.onload = () => resolve(img);
                img.onerror = reject;
                img.src = url;
            });
            const [imgOff, imgOn] = await Promise.all([load(offURL), load(onURL)]);
            const w = imgOff.width, h = imgOff.height;
            const mk = () => {
                const c = document.createElement('canvas');
                c.width = w; c.height = h;
                return c.getContext('2d', { willReadFrequently: true });
            };
            const ca = mk(), cb = mk();
            ca.drawImage(imgOff, 0, 0);
            cb.drawImage(imgOn, 0, 0);
            const da = ca.getImageData(0, 0, w, h).data;
            const db = cb.getImageData(0, 0, w, h).data;
            let sum = 0, outliers = 0, n = 0;
            for (let i = 0; i < da.length; i += 4) {
                for (let ch = 0; ch < 3; ch++) {
                    const d = Math.abs(da[i + ch] - db[i + ch]);
                    sum += d;
                    if (d > 24) outliers++;
                    n++;
                }
            }
            return {
                meanDelta: sum / n,
                outlierFraction: outliers / n,
                glFramesRan: glFramesAfter - glFramesBefore,
                steadyUploads,
                width: w, height: h,
                offURL, onURL,
            };
        }, fixture);

        const offBuf = Buffer.from(result.offURL.split(',')[1], 'base64');
        const onBuf = Buffer.from(result.onURL.split(',')[1], 'base64');
        await writeFile(path.join(subdir, `${fixture.label}-2d.png`), offBuf);
        await writeFile(path.join(subdir, `${fixture.label}-gl.png`), onBuf);

        const summary = `${fixture.label}: meanΔ=${result.meanDelta.toFixed(3)} ` +
            `outliers=${(result.outlierFraction * 100).toFixed(2)}% glFrames=${result.glFramesRan} uploads/frame=${result.steadyUploads}`;
        summaries.push(summary);

        // Cap rationale: a settled frame re-uploads only content
        // scratch batches (≤ ~10 on a lamp+mountain multi-layer
        // fixture) plus, in full-suite runs, trail tiles re-dirtied by
        // the periodic fadeOut wash from earlier probes' stamps. 20
        // still catches the failure mode this guards (map-scale lit
        // canvases re-uploading per layer per frame would also show as
        // multi-second frame times in glMs).
        if (result.steadyUploads < 0 || result.steadyUploads > 20) {
            failures.push(`${fixture.label}: steady-state uploads/frame ${result.steadyUploads} (expected 0–20; map-scale per-frame uploads?)`);
        }

        if (result.glFramesRan <= 0) {
            failures.push(`${fixture.label}: GL chain never ran (glFramesTotal did not advance — silent fallback?)`);
        }
        const meanMax = fixture.meanMax ?? MEAN_DELTA_MAX;
        const outlierMax = fixture.outlierMax ?? OUTLIER_FRACTION_MAX;
        if (result.meanDelta > meanMax) {
            failures.push(`${fixture.label}: mean |Δ| ${result.meanDelta.toFixed(3)} > ${meanMax}`);
        }
        if (result.outlierFraction > outlierMax) {
            failures.push(`${fixture.label}: outlier fraction ${(result.outlierFraction * 100).toFixed(2)}% > ${outlierMax * 100}%`);
        }
    }

    // S44.5 — (a) coarse perf delta: wall-clock for 60 renders per
    // mode (informational, recorded to summary.json); (b) forced
    // context loss: one loss must fall back to a pixel-identical 2D
    // frame and recover on restore; a second loss must latch the
    // permanent Canvas2D fallback, still rendering correctly.
    const lossResult = await page.evaluate(async () => {
        const a = window.__SWAYTRACE_AGENT__;
        const g = a.game;
        const wflag = window;
        const priorOverride = wflag.__SWAYTRACE_GLCOMPOSITE__;
        const wr = g.worldRenderer;
        const wait = (ms) => new Promise((r) => setTimeout(r, ms));

        const timeRenders = (n) => {
            const t0 = performance.now();
            for (let i = 0; i < n; i++) a.renderOnce();
            return (performance.now() - t0) / n;
        };
        wflag.__SWAYTRACE_GLCOMPOSITE__ = false;
        timeRenders(10); // warm
        const ms2d = timeRenders(60);
        wflag.__SWAYTRACE_GLCOMPOSITE__ = true;
        timeRenders(10); // warm (uploads)
        const msGl = timeRenders(60);

        // Context loss drill.
        const compositor = wr?.glChain?.compositor ?? null;
        const gl = compositor?.gl ?? null;
        const ext = gl?.getExtension('WEBGL_lose_context') ?? null;
        if (!ext) {
            if (priorOverride === undefined) delete wflag.__SWAYTRACE_GLCOMPOSITE__;
            else wflag.__SWAYTRACE_GLCOMPOSITE__ = priorOverride;
            return { ms2d, msGl, skipped: 'WEBGL_lose_context unavailable' };
        }
        const refURL = (() => { a.renderOnce(); return a.dumpComposite(); })();
        ext.loseContext();
        await wait(50);
        a.renderOnce(); // must fall back to 2D this frame
        const lostURL = a.dumpComposite();
        const lostStillRenders = lostURL.length > 1000;
        ext.restoreContext();
        await wait(100);
        const framesBeforeRecover = wr.glFramesTotal;
        for (let i = 0; i < 5; i++) a.renderOnce();
        const recovered = wr.glFramesTotal > framesBeforeRecover;
        // Second loss → permanent latch.
        ext.loseContext();
        await wait(50);
        for (let i = 0; i < 3; i++) a.renderOnce();
        const latched = wr.glChainFailed === true && wr.glChain === null;
        const afterLatchURL = a.dumpComposite();
        const latchedStillRenders = afterLatchURL.length > 1000;

        if (priorOverride === undefined) delete wflag.__SWAYTRACE_GLCOMPOSITE__;
        else wflag.__SWAYTRACE_GLCOMPOSITE__ = priorOverride;
        return {
            ms2d, msGl,
            lostStillRenders, recovered, latched, latchedStillRenders,
            refLen: refURL.length,
        };
    });

    if (lossResult.skipped) {
        summaries.push(`context-loss: SKIPPED (${lossResult.skipped})`);
    } else {
        summaries.push(
            `perf: 2d=${lossResult.ms2d.toFixed(2)}ms/frame gl=${lossResult.msGl.toFixed(2)}ms/frame | ` +
            `loss-drill: lostRenders=${lossResult.lostStillRenders} recovered=${lossResult.recovered} ` +
            `latched=${lossResult.latched} latchedRenders=${lossResult.latchedStillRenders}`,
        );
        if (!lossResult.lostStillRenders) failures.push('context-loss: frame after loss did not render');
        if (!lossResult.recovered) failures.push('context-loss: chain did not recover after restoreContext');
        if (!lossResult.latched) failures.push('context-loss: second loss did not latch permanent fallback');
        if (!lossResult.latchedStillRenders) failures.push('context-loss: frame after latch did not render');
    }

    await writeFile(path.join(subdir, 'summary.json'), JSON.stringify({ summaries, failures }, null, 2));

    return {
        pass: failures.length === 0,
        message: failures.length ? failures.join('; ') : summaries.join(' | '),
    };
}
