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
    { id: 'custom_qceju9r0v', label: 'autofig8' },
    { id: 'custom_rampeval', label: 'ramp-eval' },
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

            wflag.__SWAYTRACE_GLCOMPOSITE__ = false;
            g.loadTrack(args.id);
            a.enterPlayMode();
            a.setTimeOfDay(0.5); // noon — day frame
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
            wflag.__SWAYTRACE_GLCOMPOSITE__ = false;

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
                width: w, height: h,
                offURL, onURL,
            };
        }, fixture);

        const offBuf = Buffer.from(result.offURL.split(',')[1], 'base64');
        const onBuf = Buffer.from(result.onURL.split(',')[1], 'base64');
        await writeFile(path.join(subdir, `${fixture.label}-2d.png`), offBuf);
        await writeFile(path.join(subdir, `${fixture.label}-gl.png`), onBuf);

        const summary = `${fixture.label}: meanΔ=${result.meanDelta.toFixed(3)} ` +
            `outliers=${(result.outlierFraction * 100).toFixed(2)}% glFrames=${result.glFramesRan}`;
        summaries.push(summary);

        if (result.glFramesRan <= 0) {
            failures.push(`${fixture.label}: GL chain never ran (glFramesTotal did not advance — silent fallback?)`);
        }
        if (result.meanDelta > MEAN_DELTA_MAX) {
            failures.push(`${fixture.label}: mean |Δ| ${result.meanDelta.toFixed(3)} > ${MEAN_DELTA_MAX}`);
        }
        if (result.outlierFraction > OUTLIER_FRACTION_MAX) {
            failures.push(`${fixture.label}: outlier fraction ${(result.outlierFraction * 100).toFixed(2)}% > ${OUTLIER_FRACTION_MAX * 100}%`);
        }
    }

    await writeFile(path.join(subdir, 'summary.json'), JSON.stringify({ summaries, failures }, null, 2));

    return {
        pass: failures.length === 0,
        message: failures.length ? failures.join('; ') : summaries.join(' | '),
    };
}
