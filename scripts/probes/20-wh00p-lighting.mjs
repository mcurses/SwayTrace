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

        // Enable the in-RampRenderer probe diagnostic. Clear any stale
        // flags that earlier probes may have set on this page.
        const wflag = window;
        wflag.__SWAYTRACE_RAMP_DIAG__ = true;
        delete wflag.__SWAYTRACE_DISABLE_RAMP_WARP_LIGHT__;
        delete wflag.__SWAYTRACE_DISABLE_RAMP_CLIP__;
        delete wflag.__SWAYTRACE_RAMP_LAST__;
        delete wflag.__SWAYTRACE_RAMP_DRAWS__;
        delete wflag.__SWAYTRACE_RAMP_COMPOSITED__;

        // Load the bundle into localStorage + load it as the active track.
        a.loadCustomBundle(args.bundle);
        g.loadTrack(args.bundle.id);
        a.enterPlayMode();

        // Settle + force midnight + force a bake.
        for (let i = 0; i < 30; i++) a.renderOnce();
        a.setTimeOfDay(0.0); // midnight
        const bakeMs = a.rebakeLighting();
        for (let i = 0; i < 30; i++) a.renderOnce();

        // Position the camera near ramp 0 so the screenshot shows the warp.
        const ramps = g.track.getRampPolygons?.() ?? [];
        if (ramps.length > 0) {
            const r0 = ramps[0];
            const cx = (r0.polygon[0][0] + r0.polygon[1][0] + r0.polygon[2][0] + r0.polygon[3][0]) / 4;
            const cy = (r0.polygon[0][1] + r0.polygon[1][1] + r0.polygon[2][1] + r0.polygon[3][1]) / 4;
            a.setLocalCarPose(cx, cy, r0.fromLayer, 0, 0, 0);
            a.setCameraTarget(cx, cy);
            for (let i = 0; i < 10; i++) a.renderOnce();
        }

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

        // Ramp lit canvas + ramp polygons
        const rampLit = track.getRampLitCanvas?.();
        const rampPolygons = track.getRampPolygons?.() ?? [];
        const rampInfo = rampPolygons.map((r, i) => {
            const p = r.polygon;
            // sample ramp lit canvas at each vertex + centroid
            const cx = (p[0][0] + p[1][0] + p[2][0] + p[3][0]) / 4;
            const cy = (p[0][1] + p[1][1] + p[2][1] + p[3][1]) / 4;
            return {
                i,
                fromLayer: r.fromLayer,
                toLayer: r.toLayer,
                polygon: p,
                centroid: { x: cx, y: cy },
                pixelAtCentroid_ramp: pickPixel(rampLit, cx, cy),
                pixelAtV0_ramp: pickPixel(rampLit, p[0][0], p[0][1]),
                pixelAtV1_ramp: pickPixel(rampLit, p[1][0], p[1][1]),
                pixelAtV2_ramp: pickPixel(rampLit, p[2][0], p[2][1]),
                pixelAtV3_ramp: pickPixel(rampLit, p[3][0], p[3][1]),
            };
        });

        // Scan how many non-zero pixels exist in the ramp lit canvas
        let rampNonZero = 0; let rampTotal = 0;
        if (rampLit) {
            const ctx = rampLit.getContext('2d');
            const data = ctx.getImageData(0, 0, rampLit.width, rampLit.height).data;
            for (let i = 3; i < data.length; i += 4) {
                rampTotal++;
                if (data[i] > 0) rampNonZero++;
            }
        }

        // Encode lit canvases as PNG data URLs
        const litL0PNG = litL0 ? litL0.toDataURL('image/png') : null;
        const litL1PNG = litL1 ? litL1.toDataURL('image/png') : null;
        const rampLitPNG = rampLit ? rampLit.toDataURL('image/png') : null;

        // ISOLATED GL TEST: render a known-lit input into litGL and
        // immediately read pixels back via readPixels (works even when
        // preserveDrawingBuffer is false because we read BEFORE swap).
        const wr2 = g['worldRenderer'];
        const rampLightGL = wr2 && wr2['rampLightGL'];
        let isoTest = null;
        if (rampLightGL && rampLit) {
            try {
                rampLightGL.beginFrame();
                rampLightGL.setSourceFromCanvas(rampLit);
                // Quad covering the whole canvas, sampling the whole source.
                const cwGL = rampLightGL.getOutputCanvas().width;
                const chGL = rampLightGL.getOutputCanvas().height;
                rampLightGL.drawWarpQuad(
                    [[0, 0], [cwGL, 0], [cwGL, chGL], [0, chGL]],
                    [[0, 0], [1, 0], [1, 1], [0, 1]],
                    1.0,
                );
                // readPixels at the centroid of the rampLit halo we know
                // about (ramp 0 vertex 2 had a=191 in the source).
                // In the rampLit canvas, that's at UV (0.63, 0.45).
                // Map to litGL output canvas pixel at the same UV (since
                // we drew the whole source to the whole output).
                const gl2 = rampLightGL['gl'];
                if (gl2) {
                    const px = (0.63 * cwGL) | 0;
                    const py = (chGL - 0.45 * chGL) | 0; // flip Y for GL
                    const buf = new Uint8Array(4);
                    gl2.readPixels(px, py, 1, 1, gl2.RGBA, gl2.UNSIGNED_BYTE, buf);
                    isoTest = {
                        pxRead: { x: px, y: py },
                        canvasSize: { w: cwGL, h: chGL },
                        pixel: { r: buf[0], g: buf[1], b: buf[2], a: buf[3] },
                    };
                }
            } catch (e) {
                isoTest = { error: e.message };
            }
        }
        const rampLightGLCanvas = rampLightGL?.getOutputCanvas?.() ?? null;
        const rampLightGLPNG = rampLightGLCanvas ? rampLightGLCanvas.toDataURL('image/png') : null;
        const rampLightGLNonZero = -1;

        // Read screen pixels from the live game canvas.
        // The main canvas is appended to #sketch-holder.
        const screenCanvas = document.querySelector('#sketch-holder canvas');
        function pickScreen(x, y) {
            if (!screenCanvas) return null;
            const sctx = screenCanvas.getContext('2d');
            try {
                const d = sctx.getImageData(x, y, 1, 1).data;
                return { r: d[0], g: d[1], b: d[2], a: d[3] };
            } catch { return { error: 'no2d' }; }
        }
        // The car is at the ramp centroid (we set the camera there).
        // Sample at the canvas center (where the car is drawn) and at
        // offsets up/down/left/right by 100 px.
        const cw = screenCanvas?.width ?? 0;
        const ch = screenCanvas?.height ?? 0;
        const screenSamples = {
            canvasSize: { w: cw, h: ch },
            center: pickScreen(cw / 2 | 0, ch / 2 | 0),
            up100: pickScreen(cw / 2 | 0, (ch / 2 - 100) | 0),
            down100: pickScreen(cw / 2 | 0, (ch / 2 + 100) | 0),
            left100: pickScreen((cw / 2 - 100) | 0, ch / 2 | 0),
            right100: pickScreen((cw / 2 + 100) | 0, ch / 2 | 0),
        };

        // Day-cycle state.
        const dayCycle = {
            timeOfDay: g.dayCycle?.getActive?.(),
            isAuto: g.dayCycle?.isAuto?.(),
            shadowStrength: g.dayCycle?.getCurrentShadowStrength?.(),
        };

        // Pause the loop so the camera/car can't drift between our renders.
        a.setPaused(true);
        // Clear any draws collected before pause.
        delete window.__SWAYTRACE_RAMP_DRAWS__;
        delete window.__SWAYTRACE_RAMP_COMPOSITED__;

        // The car is the camera focus. Place car AT ramp centroid + force
        // cam.position to the matching target. Then renderOnce uses
        // moveTowards but converges to the same point (since car.position
        // and target are aligned).

        // FORCE camera to ramp 0 centroid + render.
        const cam = g.camera;
        const ws = g.worldScale;
        function worldToScreen(wx, wy) {
            return [(wx - cam.position.x) * ws + cw / 2, (wy - cam.position.y) * ws + ch / 2];
        }
        const warpSamples = [];
        let litRoadLampScreen = null;
        if (ramps.length > 0) {
            const r0 = ramps[0];
            const cx0 = (r0.polygon[0][0] + r0.polygon[1][0] + r0.polygon[2][0] + r0.polygon[3][0]) / 4;
            const cy0 = (r0.polygon[0][1] + r0.polygon[1][1] + r0.polygon[2][1] + r0.polygon[3][1]) / 4;
            cam.position.x = cx0;
            cam.position.y = cy0;
            a.setLocalCarPose(cx0, cy0, r0.fromLayer, 0, 0, 0);
            // Also override prevPos so render-time interp doesn't lerp from
            // a stale value.
            const car = g.playerManager.getLocalPlayer()?.car;
            if (car) {
                if (car.prevPos) { car.prevPos.x = cx0; car.prevPos.y = cy0; }
                if (typeof car.prevAngle === 'number') car.prevAngle = 0;
            }
            // Set camera position to the math that puts (cx0, cy0) at canvas center.
            cam.position.x = -cx0 + (cw / ws) / 2;
            cam.position.y = -cy0 + (ch / ws) / 2;
            // Render TWICE to let any one-frame lerp converge.
            a.renderOnce();
            cam.position.x = -cx0 + (cw / ws) / 2;
            cam.position.y = -cy0 + (ch / ws) / 2;
            // Clear draws from the first warm-up render
            delete window.__SWAYTRACE_RAMP_DRAWS__;
            a.renderOnce();
            // Sample warp centroids (using current camera state).
            for (let i = 0; i < ramps.length; i++) {
                const r = ramps[i];
                const p = r.polygon;
                const cx = (p[0][0] + p[1][0] + p[2][0] + p[3][0]) / 4;
                const cy = (p[0][1] + p[1][1] + p[2][1] + p[3][1]) / 4;
                const [scx, scy] = worldToScreen(cx, cy);
                warpSamples.push({
                    rampIdx: i,
                    world: { x: cx, y: cy },
                    cameraPos: { x: cam.position.x, y: cam.position.y },
                    worldScale: ws,
                    screen: { x: scx | 0, y: scy | 0 },
                    pixel: pickScreen(scx | 0, scy | 0),
                    insideCanvas: scx >= 0 && scx < cw && scy >= 0 && scy < ch,
                });
                // Also sample several points across the polygon to see the
                // full distribution.
                for (let vi = 0; vi < 4; vi++) {
                    const [vx, vy] = worldToScreen(p[vi][0], p[vi][1]);
                    warpSamples.push({
                        rampIdx: i,
                        vertex: vi,
                        world: { x: p[vi][0], y: p[vi][1] },
                        screen: { x: vx | 0, y: vy | 0 },
                        pixel: pickScreen(vx | 0, vy | 0),
                        insideCanvas: vx >= 0 && vx < cw && vy >= 0 && vy < ch,
                    });
                }
            }
            // Sample at a known-lit L=0 lamp for comparison.
            const litRoadLamp = lamps.find((l) => l.roadLayer === 0);
            if (litRoadLamp) {
                const [lsx, lsy] = worldToScreen(litRoadLamp.x, litRoadLamp.y);
                litRoadLampScreen = {
                    lamp: { x: litRoadLamp.x, y: litRoadLamp.y },
                    screen: { x: lsx | 0, y: lsy | 0 },
                    pixel: pickScreen(lsx | 0, lsy | 0),
                    insideCanvas: lsx >= 0 && lsx < cw && lsy >= 0 && lsy < ch,
                };
            }
        }

        // (camera + warp sampling moved below, AFTER the camera is forced
        // to the ramp centroid and a render has happened)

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
            rampLitPNG,
            rampLitSize: rampLit ? { w: rampLit.width, h: rampLit.height } : null,
            rampPolygonCount: rampPolygons.length,
            rampInfo,
            rampNonZero,
            rampTotal,
            rampNonZeroPct: rampTotal > 0 ? (rampNonZero / rampTotal * 100).toFixed(2) : null,
            rampLightGLPNG,
            rampLightGLNonZero,
            rampLightGLSize: rampLightGLCanvas ? { w: rampLightGLCanvas.width, h: rampLightGLCanvas.height } : null,
            screenSamples,
            warpSamples,
            litRoadLampScreen,
            dayCycle,
            isoTest,
            rampDiag: {
                last: window.__SWAYTRACE_RAMP_LAST__ ?? null,
                draws: window.__SWAYTRACE_RAMP_DRAWS__ ?? [],
                composited: window.__SWAYTRACE_RAMP_COMPOSITED__ ?? false,
            },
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
    if (report.rampLitPNG) {
        const buf = Buffer.from(report.rampLitPNG.split(',')[1], 'base64');
        await writeFile(path.join(subdir, 'rampLitCanvas.png'), buf);
    }
    if (report.rampLightGLPNG) {
        const buf = Buffer.from(report.rampLightGLPNG.split(',')[1], 'base64');
        await writeFile(path.join(subdir, 'rampLightGL-output.png'), buf);
    }

    // Drop the PNG payloads from the JSON dump for readability.
    const { litL0PNG, litL1PNG, rampLitPNG, rampLightGLPNG, ...slim } = report;
    await writeFile(
        path.join(subdir, 'report.json'),
        JSON.stringify(slim, null, 2),
    );

    // Take fresh screenshot AFTER the in-evaluate camera-on-ramp move +
    // render. (The earlier `live.png` from before was at default cam.)
    await page.evaluate(() => {
        const a = window.__SWAYTRACE_AGENT__;
        a.renderOnce();
    });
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
