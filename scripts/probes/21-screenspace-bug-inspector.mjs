/**
 * Screen-space bug inspector — captures the in-game composite at a
 * world XY and dumps an overlay PNG with every relevant polygon edge
 * projected to its actual screen position via per-layer parallax.
 *
 * Usage (via visual-probe harness):
 *
 *   node scripts/visual-probe.mjs 21-screenspace
 *     ↳ default: loads wh00p from /Users/max/Downloads/wh00p.json,
 *        captures at the centroid of the first L=1 chunk, midnight.
 *
 *   node scripts/visual-probe.mjs 21-screenspace \
 *     --xy=5847,3559 --time=midnight --zoom=2 --bundle=wh00p.json
 *
 *   Or run interactively to mark spots:
 *     1. node scripts/visual-probe.mjs 21-screenspace --interactive --bundle=wh00p.json
 *     2. Click the canvas wherever you see a bug (multiple clicks ok).
 *     3. Press Enter in the terminal.
 *     4. Probe captures composite + overlay at every clicked XY.
 *
 * Outputs (under agent-docs/visual-probes/screenspace-bug-inspector/):
 *   - capture-<i>-composite.png  — what the player sees at that XY
 *   - capture-<i>-overlay.png    — same composite + color-coded
 *                                  polygon edges:
 *       yellow stroke   = L=0 chunk polygon (drawn at L=0 parallax)
 *       red stroke      = L=1+ chunk polygon (drawn at L's parallax)
 *       cyan stroke     = ramp polygons (v0/v3 at low-layer parallax,
 *                          v1/v2 at high-layer parallax — i.e. exactly
 *                          how the warp draws them on screen)
 *       green dot       = lamp position (drawn at lamp.roadLayer
 *                          parallax)
 *       green ring      = lamp radius (same parallax)
 *       white text      = lamp index + roadLayer label
 *   - report.json — captured XYs, light state, polygon counts, etc.
 *
 * The point of this probe: every visible artifact (BLUE dark stripe,
 * RED light leak, "floating triangle") sits on top of one or more
 * polygon edges. The overlay lets us see WHICH polygon edge is
 * responsible without guessing.
 */

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';

function parseArgs(argv) {
    const args = {};
    for (const a of argv) {
        const m = a.match(/^--([^=]+)=(.*)$/);
        if (m) args[m[1]] = m[2];
        else if (a.startsWith('--')) args[a.slice(2)] = true;
    }
    return args;
}

const TIME_MAP = { midnight: 0.0, sunrise: 0.25, noon: 0.5, sunset: 0.75 };

export async function run({ page, outDir, probeArgs }) {
    const subdir = path.join(outDir, 'screenspace-bug-inspector');
    await mkdir(subdir, { recursive: true });

    const args = parseArgs(probeArgs ?? []);
    const bundlePath = args.bundle ?? '/Users/max/Downloads/wh00p.json';
    const timeKey = args.time ?? 'midnight';
    const timeOfDay = TIME_MAP[timeKey] ?? Number(timeKey);
    const interactive = !!args.interactive;
    const xyArg = args.xy; // "x,y" or "x1,y1;x2,y2;..."

    let bundle = null;
    try {
        const bundleText = await readFile(bundlePath, 'utf-8');
        bundle = JSON.parse(bundleText);
    } catch (err) {
        return { pass: false, message: `Failed to read bundle ${bundlePath}: ${err.message}` };
    }

    // Parse XY list. Each entry: { x: number, y: number, label?: string }
    let targetXYs = [];
    if (xyArg) {
        for (const pair of xyArg.split(';')) {
            const [xs, ys] = pair.split(',');
            const x = Number(xs); const y = Number(ys);
            if (Number.isFinite(x) && Number.isFinite(y)) {
                targetXYs.push({ x, y });
            }
        }
    }

    // Boot the track + capture default fallback XY if none given + the
    // bridge centroid for orientation.
    const setup = await page.evaluate(async (a) => {
        const ag = window.__SWAYTRACE_AGENT__;
        const g = ag.game;
        ag.loadCustomBundle(a.bundle);
        g.loadTrack(a.bundle.id);
        ag.enterPlayMode();
        for (let i = 0; i < 30; i++) ag.renderOnce();
        ag.setTimeOfDay(a.timeOfDay);
        ag.rebakeLighting();
        for (let i = 0; i < 20; i++) ag.renderOnce();

        // Install click capture so the interactive mode can mark XYs.
        ag.installClickCapture();

        // Compute a sensible default XY = centroid of the first L=1
        // chunk (= bridge crossing area on wh00p-like tracks).
        const chunks = ag.getExtraChunks();
        let defaultXY = null;
        for (const c of chunks) {
            if (c.layer === 1 && c.rings.length > 0) {
                const ring = c.rings[0];
                let mx = 0, my = 0;
                for (const v of ring) { mx += v[0]; my += v[1]; }
                defaultXY = { x: mx / ring.length, y: my / ring.length };
                break;
            }
        }
        // Also surface bake worldRect + light state for the report.
        const wr = g.track.getLightingWorldRect?.();
        const light = ag.getLightState?.();
        const lamps = ag.getStreetLamps();
        return { defaultXY, worldRect: wr, light, lampCount: lamps.length, chunkCount: chunks.length };
    }, { bundle, timeOfDay });

    if (targetXYs.length === 0 && !interactive) {
        if (setup.defaultXY) {
            targetXYs.push(setup.defaultXY);
        } else {
            return { pass: false, message: 'No --xy given and could not pick a default (no L=1 chunk on this bundle)' };
        }
    }

    // Interactive mode: leave the browser open, wait for user clicks,
    // then poll for captured clicks via a polling readline.
    if (interactive) {
        process.stdout.write(`Probe in interactive mode. Click the canvas to mark bug locations.\nPress ENTER when done…`);
        await new Promise((resolve) => {
            process.stdin.resume();
            process.stdin.once('data', () => {
                process.stdin.pause();
                resolve();
            });
        });
        const clicks = await page.evaluate(() => window.__SWAYTRACE_AGENT__.getLastClicks());
        for (const c of clicks) targetXYs.push({ x: c.world.x, y: c.world.y, label: `click L=${c.layer}` });
        if (targetXYs.length === 0) {
            return { pass: false, message: 'Interactive mode but no clicks recorded' };
        }
    }

    // For each target XY: pin camera, screenshot composite, build
    // overlay PNG. Report aggregates everything.
    const captures = [];
    for (let idx = 0; idx < targetXYs.length; idx++) {
        const xy = targetXYs[idx];
        const capture = await page.evaluate(async (a) => {
            const ag = window.__SWAYTRACE_AGENT__;
            const g = ag.game;
            ag.pinCameraToWorld(a.x, a.y, 12);
            // Re-pin one more time and render twice (defensive).
            for (let i = 0; i < 4; i++) ag.renderOnce();

            const compositePNG = ag.dumpScreenComposite();
            if (!compositePNG) return { error: 'no composite' };

            // Build overlay = composite + projected polygon edges.
            const compositeCanvas = document.querySelector('#sketch-holder canvas');
            const ov = document.createElement('canvas');
            ov.width = compositeCanvas.width;
            ov.height = compositeCanvas.height;
            const oc = ov.getContext('2d');
            if (!oc) return { error: 'no overlay ctx' };
            oc.drawImage(compositeCanvas, 0, 0);

            // Helper: project a ring's vertices to screen at the given
            // per-vertex layer factors. `layerForVert` = function or array.
            function strokeRingAtLayers(ring, layerForVert, strokeStyle, lineWidth) {
                if (!ring || ring.length < 2) return;
                oc.strokeStyle = strokeStyle;
                oc.lineWidth = lineWidth;
                oc.beginPath();
                for (let i = 0; i < ring.length; i++) {
                    const layer = typeof layerForVert === 'function' ? layerForVert(i) : (layerForVert[i] ?? 0);
                    const s = ag.worldToScreenForLayer(layer, ring[i][0], ring[i][1]);
                    if (i === 0) oc.moveTo(s.sx, s.sy);
                    else oc.lineTo(s.sx, s.sy);
                }
                oc.closePath();
                oc.stroke();
            }

            // (1) Chunks — each at its own layer's parallax factor.
            const chunks = ag.getExtraChunks();
            for (const c of chunks) {
                const style = c.layer === 0
                    ? 'rgba(255, 230, 80, 0.85)'
                    : c.layer === 1
                        ? (c.bridgeOver ? 'rgba(255, 60, 60, 0.95)' : 'rgba(255, 160, 0, 0.85)')
                        : 'rgba(255, 80, 200, 0.85)';
                for (const ring of c.rings) {
                    strokeRingAtLayers(ring, () => c.layer, style, 2);
                }
            }

            // (2) Ramps — cyan; v0/v3 at LOW-layer parallax, v1/v2 at
            // HIGH-layer parallax. Exactly how the warp shader renders.
            const ramps = g.track.getRampPolygons?.() ?? [];
            for (let ri = 0; ri < ramps.length; ri++) {
                const r = ramps[ri];
                const p = r.polygon;
                if (p.length < 4) continue;
                const lo = Math.min(r.fromLayer, r.toLayer);
                const hi = Math.max(r.fromLayer, r.toLayer);
                const fromIsLo = r.fromLayer === lo;
                // v0/v3 = from-side (per buildSeamPolygon order)
                // v1/v2 = to-side
                const vertLayer = (i) => {
                    const isFromSide = (i === 0 || i === 3);
                    const onLowSide = isFromSide ? fromIsLo : !fromIsLo;
                    return onLowSide ? lo : hi;
                };
                strokeRingAtLayers(p, vertLayer, 'rgba(0, 220, 255, 0.95)', 2.5);
                // Label vertices for orientation.
                oc.fillStyle = 'rgba(255, 255, 255, 0.95)';
                oc.font = '12px sans-serif';
                for (let vi = 0; vi < 4; vi++) {
                    const s = ag.worldToScreenForLayer(vertLayer(vi), p[vi][0], p[vi][1]);
                    oc.fillText(`r${ri}v${vi}(L${vertLayer(vi)})`, s.sx + 4, s.sy - 4);
                }
                // Highlight low-side edge (v0-v3) and high-side edge (v1-v2)
                oc.strokeStyle = 'rgba(0, 255, 120, 0.9)';
                oc.lineWidth = 3;
                oc.beginPath();
                const lo0 = ag.worldToScreenForLayer(vertLayer(0), p[0][0], p[0][1]);
                const lo3 = ag.worldToScreenForLayer(vertLayer(3), p[3][0], p[3][1]);
                oc.moveTo(lo0.sx, lo0.sy); oc.lineTo(lo3.sx, lo3.sy);
                oc.stroke();
                oc.strokeStyle = 'rgba(255, 80, 220, 0.9)';
                oc.beginPath();
                const hi1 = ag.worldToScreenForLayer(vertLayer(1), p[1][0], p[1][1]);
                const hi2 = ag.worldToScreenForLayer(vertLayer(2), p[2][0], p[2][1]);
                oc.moveTo(hi1.sx, hi1.sy); oc.lineTo(hi2.sx, hi2.sy);
                oc.stroke();
            }

            // (3) Lamps — green dot + green ring at lamp.roadLayer parallax.
            const lamps = ag.getStreetLamps();
            oc.font = '11px sans-serif';
            for (let li = 0; li < lamps.length; li++) {
                const l = lamps[li];
                const s = ag.worldToScreenForLayer(l.roadLayer, l.x, l.y);
                // Skip lamps clearly off-screen for cleanliness.
                if (s.sx < -200 || s.sx > ov.width + 200 || s.sy < -200 || s.sy > ov.height + 200) continue;
                // Lamp position
                oc.fillStyle = 'rgba(80, 255, 120, 1.0)';
                oc.beginPath();
                oc.arc(s.sx, s.sy, 4, 0, Math.PI * 2);
                oc.fill();
                // Lamp radius ring (project a perpendicular world point
                // by `radius` units and use the screen distance — this
                // is correct for uniform parallax).
                const sRadius = ag.worldToScreenForLayer(l.roadLayer, l.x + l.radius, l.y);
                const screenR = Math.abs(sRadius.sx - s.sx);
                oc.strokeStyle = 'rgba(80, 255, 120, 0.55)';
                oc.lineWidth = 1.5;
                oc.beginPath();
                oc.arc(s.sx, s.sy, screenR, 0, Math.PI * 2);
                oc.stroke();
                // Label
                oc.fillStyle = 'rgba(255, 255, 255, 0.95)';
                oc.fillText(`#${li} L${l.roadLayer}`, s.sx + 6, s.sy + 4);
            }

            // (4) Mark the camera target XY on screen (yellow crosshair).
            const tgt = ag.worldToScreenForLayer(0, a.x, a.y);
            oc.strokeStyle = 'rgba(255, 240, 0, 0.95)';
            oc.lineWidth = 2;
            oc.beginPath();
            oc.moveTo(tgt.sx - 15, tgt.sy); oc.lineTo(tgt.sx + 15, tgt.sy);
            oc.moveTo(tgt.sx, tgt.sy - 15); oc.lineTo(tgt.sx, tgt.sy + 15);
            oc.stroke();
            oc.fillStyle = 'rgba(255, 240, 0, 1.0)';
            oc.font = '14px sans-serif';
            oc.fillText(`@ (${a.x.toFixed(0)}, ${a.y.toFixed(0)})`, tgt.sx + 18, tgt.sy - 8);

            const overlayPNG = ov.toDataURL('image/png');
            return {
                compositePNG, overlayPNG,
                lampCount: lamps.length,
                rampCount: ramps.length,
                chunkCount: chunks.length,
            };
        }, { x: xy.x, y: xy.y });

        if (capture.error) {
            return { pass: false, message: `capture ${idx}: ${capture.error}` };
        }

        const compBuf = Buffer.from(capture.compositePNG.split(',')[1], 'base64');
        await writeFile(path.join(subdir, `capture-${idx}-composite.png`), compBuf);
        const ovBuf = Buffer.from(capture.overlayPNG.split(',')[1], 'base64');
        await writeFile(path.join(subdir, `capture-${idx}-overlay.png`), ovBuf);

        captures.push({
            idx,
            label: xy.label ?? null,
            worldXY: { x: xy.x, y: xy.y },
            lampCount: capture.lampCount,
            rampCount: capture.rampCount,
            chunkCount: capture.chunkCount,
        });
    }

    const report = {
        bundlePath,
        timeOfDay,
        setup,
        captures,
    };
    await writeFile(path.join(subdir, 'report.json'), JSON.stringify(report, null, 2));

    return {
        pass: true,
        message: `${captures.length} capture(s) at ${captures.map(c => `(${c.worldXY.x.toFixed(0)},${c.worldXY.y.toFixed(0)})`).join(' ')} — see ${subdir}`,
    };
}
