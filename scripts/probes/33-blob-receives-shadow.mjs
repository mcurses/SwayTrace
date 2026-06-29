/**
 * Probe E51 — mountains & props RECEIVE shadows.
 *
 * Fixture `mtn-shadow`: a TALL mountain (peak 9) at (3000,2000) and a SHORT one
 * (peak 2) at (3060,2520). Under a sun whose shadow falls toward the short
 * mountain, the tall peak's shadow should darken the short mountain's silhouette.
 *
 * Verification is a clean A/B toggle of the blob-receiver feature
 * (`window.__SWAYTRACE_BLOB_SHADOWS__`): render the scene with it ON and OFF,
 * scan a grid of points over the mountains, and find the largest darkening
 * (OFF − ON) — that darkening IS the shadow landing on a blob. Pre-E51 (OFF)
 * there is none, so the max darkening is ~0; with it ON a real shadow appears.
 * Also dumps the ON frame to eyeball.
 */
import { writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';

const TRACK_ID = 'custom_mtnshadow';
const TALL = { x: 3000, y: 2000 };
const SHORT = { x: 3060, y: 2520 };

export async function run({ page, outDir }) {
    const r = await page.evaluate(async ({ trackId, TALL, SHORT }) => {
        const a = window.__SWAYTRACE_AGENT__; const g = a.game;
        g.loadTrack(trackId);
        a.enterPlayMode();
        await new Promise((res) => { const t = setInterval(() => { if (g.net?.socketId) { clearInterval(t); res(); } }, 50); setTimeout(res, 8000); });
        a.suspendRemoteInterp?.(true);
        a.setPaused?.(true);
        // Runs on the default composite path (GL). The A/B toggles only the
        // blob-receiver, so it verifies the feature on whatever path ships.

        // A sun with a strong, fairly low shadow (any clear direction is fine —
        // the A/B scan finds the shadow wherever it lands on the blobs).
        let sun = null;
        for (let i = 0; i < 24; i++) {
            const t = i / 24;
            a.setTimeOfDay(t);
            const l = a.getLightState();
            if (l && l.shadowStrength > 0.35 && l.elevation < 0.45) { sun = { t, ...l }; break; }
        }
        if (!sun) { a.setTimeOfDay(0.5); sun = { t: 0.5, ...a.getLightState() }; }
        a.setTimeOfDay(sun.t);

        const camX = (TALL.x + SHORT.x) / 2, camY = (TALL.y + SHORT.y) / 2;
        const win = window;

        const renderAndSample = (flag) => {
            win.__SWAYTRACE_BLOB_SHADOWS__ = flag;
            for (let i = 0; i < 18; i++) { a.setCameraTarget(camX, camY); a.renderOnce(); }
            // Scan a grid over both mountains, sampling each blob layer.
            const grid = [];
            for (const mtn of [TALL, SHORT]) {
                for (let dx = -180; dx <= 180; dx += 45) {
                    for (let dy = -180; dy <= 180; dy += 45) {
                        for (const layer of [0, 1, 2]) {
                            const p = a.samplePixelCompositeForLayer(layer, mtn.x + dx, mtn.y + dy);
                            grid.push({ a: p.a, lum: p.r + p.g + p.b });
                        }
                    }
                }
            }
            return grid;
        };

        const on = renderAndSample(true);
        const off = renderAndSample(false);
        win.__SWAYTRACE_BLOB_SHADOWS__ = true;
        for (let i = 0; i < 6; i++) { a.setCameraTarget(camX, camY); a.renderOnce(); }
        const shot = a.dumpComposite ? a.dumpComposite() : null;

        // Largest darkening introduced by turning the feature ON, among points
        // that are on a mountain in BOTH renders (alpha high, same sample set).
        let maxDarken = 0, maxBrighten = 0, opaqueCount = 0, diffCount = 0;
        for (let i = 0; i < on.length; i++) {
            if (on[i].a >= 200 && off[i].a >= 200) {
                opaqueCount++;
                const d = off[i].lum - on[i].lum;
                if (d > maxDarken) maxDarken = d;
                if (-d > maxBrighten) maxBrighten = -d;
                if (Math.abs(d) > 2) diffCount++;
            }
        }
        return { sun: { t: sun.t, elevation: sun.elevation }, maxDarken, maxBrighten, diffCount, opaqueCount, shot };
    }, { trackId: TRACK_ID, TALL, SHORT });

    if (r.error) return { pass: false, message: r.error };
    if (r.shot) {
        const subdir = path.join(outDir, 'blob-shadow');
        await mkdir(subdir, { recursive: true });
        await writeFile(path.join(subdir, 'mtn-shadow.png'), Buffer.from(String(r.shot).replace(/^data:image\/png;base64,/, ''), 'base64'));
    }

    const fails = [];
    if (r.opaqueCount < 20) fails.push(`scene invalid: only ${r.opaqueCount} on-mountain samples — mountains not framed/baked`);
    if (r.maxDarken < 14) fails.push(`mountains do NOT receive shadows: turning the blob-receiver ON darkened the mountains by at most ${r.maxDarken} lum (need ≥14)`);

    const pass = fails.length === 0;
    return {
        pass,
        message: pass
            ? `mountains receive shadows: blob-receiver ON darkens a mountain by up to ${r.maxDarken} lum vs OFF (${r.opaqueCount} on-mountain samples, sun t=${r.sun.t.toFixed(2)} elev=${r.sun.elevation.toFixed(2)})`
            : `${fails.join(' | ')} | DBG maxDarken=${r.maxDarken} maxBrighten=${r.maxBrighten} diffCount=${r.diffCount}/${r.opaqueCount} | see blob-shadow/mtn-shadow.png`,
    };
}
