/**
 * Probe — diagnose lighting on wh00p track.
 * Loads /Users/max/Downloads/wh00p.json, sets midnight, dumps:
 *   - lamp list (position, layer, radius, bulbHeight)
 *   - bake worldRect
 *   - lit canvas as PNG for each road layer
 *   - per-lamp pixel value at (lamp.x, lamp.y) in the lit canvas
 *   - per-lamp pixel value 50 units INWARD from the lamp (into the road)
 *   - count of bake occluders (bridge polygons) that survived the filter
 * Output: agent-docs/visual-probes/wh00p-lighting/
 */

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';

export async function run({ page, outDir }) {
    const subdir = path.join(outDir, 'wh00p-lighting');
    await mkdir(subdir, { recursive: true });

    // Read the bundle JSON locally and inject.
    const bundleText = await readFile('/Users/max/Downloads/wh00p.json', 'utf-8');
    const bundle = JSON.parse(bundleText);

    const report = await page.evaluate(async (args) => {
        const a = window.__SWAYTRACE_AGENT__;
        const g = a.game;

        // Load the bundle into localStorage + load it as the active track.
        a.loadCustomBundle(args.bundle);
        g.loadTrack(args.bundle.id);
        a.enterPlayMode();

        // Settle + force midnight + force a bake.
        for (let i = 0; i < 30; i++) a.renderOnce();
        a.setTimeOfDay(0.0); // midnight
        const bakeMs = a.rebakeLighting();
        for (let i = 0; i < 30; i++) a.renderOnce();

        const track = g.track;
        const lamps = track.getStreetLamps();
        const wr = track.getLightingWorldRect?.();
        const litL0 = track.getLightingCanvas?.(0);
        const litL1 = track.getLightingCanvas?.(1);

        // Sample the lit canvas at (lamp.x, lamp.y) and at a point
        // 50 units inward toward the centerline.
        // E34.4 — centerlineSamples + annotations now live on track.renderState.
        const samples = track['renderState']?.centerlineSamples ?? track['centerlineSamples'] ?? [];
        const annotationsArr = track['renderState']?.centerlineAnnotations ?? track['centerlineAnnotations'] ?? [];
        function nearestSample(x, y) {
            let bi = 0, bd = Infinity;
            for (let i = 0; i < samples.length; i++) {
                const s = samples[i];
                const d2 = (s.x - x) * (s.x - x) + (s.y - y) * (s.y - y);
                if (d2 < bd) { bd = d2; bi = i; }
            }
            return { idx: bi, sample: samples[bi] };
        }

        function pickPixel(canvas, worldX, worldY) {
            if (!canvas || !wr) return null;
            const px = Math.round((worldX - wr.x) * canvas.width / wr.w);
            const py = Math.round((worldY - wr.y) * canvas.height / wr.h);
            if (px < 0 || py < 0 || px >= canvas.width || py >= canvas.height) {
                return { px, py, outOfCanvas: true };
            }
            const d = canvas.getContext('2d').getImageData(px, py, 1, 1).data;
            return { px, py, r: d[0], g: d[1], b: d[2], a: d[3] };
        }

        const lampReport = lamps.map((l, i) => {
            const near = nearestSample(l.x, l.y);
            // Inward direction = (sample - lamp), normalized
            const dx = near.sample.x - l.x;
            const dy = near.sample.y - l.y;
            const len = Math.hypot(dx, dy) || 1;
            const inX = l.x + dx / len * 50;
            const inY = l.y + dy / len * 50;
            return {
                idx: i,
                x: l.x.toFixed(1), y: l.y.toFixed(1),
                roadLayer: l.roadLayer,
                radius: l.radius.toFixed(1),
                bulbHeight: l.bulbHeight,
                physHeight: l.roadLayer * 50 + l.bulbHeight,
                nearestCenterlineSampleLayer: annotationsArr[near.idx]?.layer ?? null,
                pixelAtLamp_L0: pickPixel(litL0, l.x, l.y),
                pixelInward50_L0: pickPixel(litL0, inX, inY),
                pixelAtLamp_L1: pickPixel(litL1, l.x, l.y),
            };
        });

        // Per-chunk info from layerGeo
        const layerGeo = track['layerGeo'];
        const bounds = layerGeo?.getBoundariesForRender?.() ?? [];
        const chunkLayers = layerGeo?.getLayerForRender?.() ?? [];
        const bridgeOver = layerGeo?.getBridgeOverForRender?.() ?? [];
        const chunkInfo = bounds.map((rings, i) => ({
            i,
            layer: chunkLayers[i],
            bridgeOver: bridgeOver[i],
            rings: rings.length,
            firstRingVerts: rings[0]?.length ?? 0,
            // Bounding box of the chunk's first ring
            bbox: rings[0] ? (function() {
                let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
                for (const p of rings[0]) {
                    if (p[0] < minX) minX = p[0];
                    if (p[1] < minY) minY = p[1];
                    if (p[0] > maxX) maxX = p[0];
                    if (p[1] > maxY) maxY = p[1];
                }
                return { minX, minY, maxX, maxY, w: maxX - minX, h: maxY - minY };
            })() : null,
        }));

        // Encode lit canvases as PNG data URLs
        const litL0PNG = litL0 ? litL0.toDataURL('image/png') : null;
        const litL1PNG = litL1 ? litL1.toDataURL('image/png') : null;

        // Track basic stats
        const trackInfo = {
            trackId: g.session.trackName,
            mapSize: g.mapSize,
            roadLayers: track.getRoadLayers(),
            usedRenderLayers: track.getUsedRenderLayers(),
            suppressPrimary: track.isPrimarySuppressed(),
            centerlineSampleCount: samples.length,
            centerlineSampleLayers: [...new Set(annotationsArr.map(a => a.layer))].sort(),
            checkpointCount: (track.checkpoints ?? []).length,
        };

        return {
            bakeMs,
            wr,
            trackInfo,
            lampCount: lamps.length,
            lampReport,
            chunkInfo,
            litL0Size: litL0 ? { w: litL0.width, h: litL0.height } : null,
            litL1Size: litL1 ? { w: litL1.width, h: litL1.height } : null,
            litL0PNG,
            litL1PNG,
        };
    }, { bundle });

    // Save the PNGs to disk
    if (report.litL0PNG) {
        const buf = Buffer.from(report.litL0PNG.split(',')[1], 'base64');
        await writeFile(path.join(subdir, 'litCanvas-L0.png'), buf);
    }
    if (report.litL1PNG) {
        const buf = Buffer.from(report.litL1PNG.split(',')[1], 'base64');
        await writeFile(path.join(subdir, 'litCanvas-L1.png'), buf);
    }

    // Drop the PNG payloads from the JSON dump for readability.
    const { litL0PNG, litL1PNG, ...slim } = report;
    await writeFile(
        path.join(subdir, 'report.json'),
        JSON.stringify(slim, null, 2),
    );

    // Also take a screenshot of the live canvas at midnight.
    await page.screenshot({ path: path.join(subdir, 'live.png'), fullPage: false });

    // Pass criterion: at least one L=0 lamp must produce light at its
    // own kerb (alpha > 0 within 50 units inward). Catches the original
    // bug where DST_OUT cross-erase zeroed most lamps' contributions.
    const l0Lamps = report.lampReport.filter((l) => l.roadLayer === 0);
    const lit = l0Lamps.filter((l) => (l.pixelInward50_L0?.a ?? 0) > 0);
    const ratio = l0Lamps.length > 0 ? lit.length / l0Lamps.length : 0;
    const pass = ratio >= 0.9; // tolerate 1-2 edge cases (lamps with weird centerline alignment)
    return {
        pass,
        message: `${lit.length}/${l0Lamps.length} L=0 lamps lit (need ≥90%); bake ${report.bakeMs.toFixed(1)}ms`,
    };
}
