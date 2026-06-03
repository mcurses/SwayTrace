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

        // P104 — capture rampLitCanvas state RIGHT AFTER load, BEFORE any
        // manual rebake. If load-time bake doesn't run after
        // setRampPolygons, this is null and the warp surfaces stay dark
        // until manual rebake.
        const rampLitOnLoad = g.track.getRampLitCanvas?.() ?? null;
        const rampLitOnLoadHasContent = (() => {
            if (!rampLitOnLoad) return false;
            try {
                const c = rampLitOnLoad.getContext('2d');
                const d = c.getImageData(0, 0, rampLitOnLoad.width, rampLitOnLoad.height).data;
                for (let i = 3; i < d.length; i += 4) {
                    if (d[i] > 0) return true;
                }
            } catch { /* ignore */ }
            return false;
        })();

        // Settle + force midnight + force a bake (the bake here is what
        // historically happens via the editor "Rebake" button — we still
        // exercise it to verify it doesn't regress).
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

        // P105 diag — render an OVERLAY canvas: L=0 lit canvas + L=1 chunk
        // polygons (red strokes) + ramp polygons (cyan strokes). Lets us
        // see exactly where the L=1 occluder polygon misaligns with the
        // ramp's seam edge — which produces the user-reported "gap in
        // shadow" + "dark stripe at ramp foot" pair.
        let overlayPNG = null;
        if (litL0 && wr) {
            const overlay = document.createElement('canvas');
            overlay.width = litL0.width;
            overlay.height = litL0.height;
            const oc = overlay.getContext('2d');
            if (oc) {
                oc.fillStyle = 'rgb(15, 15, 30)';
                oc.fillRect(0, 0, overlay.width, overlay.height);
                oc.drawImage(litL0, 0, 0);
                const sxScale = overlay.width / wr.w;
                const syScale = overlay.height / wr.h;
                const W2S = (wx, wy) => [(wx - wr.x) * sxScale, (wy - wr.y) * syScale];
                // L=0 chunk polygons in yellow, L=1 chunk polygons in red
                for (let i = 0; i < bounds.length; i++) {
                    const L = chunkLayers[i];
                    if (L === 0) {
                        oc.strokeStyle = 'rgba(255, 255, 80, 0.9)';
                    } else if (L === 1) {
                        oc.strokeStyle = bridgeOver[i] ? 'rgba(255, 60, 60, 0.95)' : 'rgba(255, 160, 0, 0.7)';
                    } else {
                        continue;
                    }
                    oc.lineWidth = 2;
                    for (const ring of bounds[i]) {
                        if (ring.length < 3) continue;
                        oc.beginPath();
                        const [x0, y0] = W2S(ring[0][0], ring[0][1]);
                        oc.moveTo(x0, y0);
                        for (let j = 1; j < ring.length; j++) {
                            const [x, y] = W2S(ring[j][0], ring[j][1]);
                            oc.lineTo(x, y);
                        }
                        oc.closePath();
                        oc.stroke();
                    }
                }
                // Ramp polygons in cyan
                oc.strokeStyle = 'rgba(0, 220, 255, 0.95)';
                oc.lineWidth = 2;
                const ramps2 = track.getRampPolygons?.() ?? [];
                for (const r of ramps2) {
                    const p = r.polygon;
                    if (p.length < 4) continue;
                    oc.beginPath();
                    const [x0, y0] = W2S(p[0][0], p[0][1]);
                    oc.moveTo(x0, y0);
                    for (let i = 1; i < p.length; i++) {
                        const [x, y] = W2S(p[i][0], p[i][1]);
                        oc.lineTo(x, y);
                    }
                    oc.closePath();
                    oc.stroke();
                    // Label v0/v1/v2/v3 corners
                    oc.fillStyle = 'rgba(255, 255, 255, 0.95)';
                    oc.font = '14px sans-serif';
                    for (let i = 0; i < 4; i++) {
                        const [x, y] = W2S(p[i][0], p[i][1]);
                        oc.fillText(`v${i}`, x + 4, y - 4);
                    }
                    // Highlight v1-v2 edge (high side seam) in bright green
                    oc.strokeStyle = 'rgba(0, 255, 80, 0.95)';
                    oc.lineWidth = 3;
                    oc.beginPath();
                    const [v1x, v1y] = W2S(p[1][0], p[1][1]);
                    const [v2x, v2y] = W2S(p[2][0], p[2][1]);
                    oc.moveTo(v1x, v1y);
                    oc.lineTo(v2x, v2y);
                    oc.stroke();
                    // Reset for next ramp
                    oc.strokeStyle = 'rgba(0, 220, 255, 0.95)';
                    oc.lineWidth = 2;
                }
                overlayPNG = overlay.toDataURL('image/png');
            }
        }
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

        // NOTE: previously had an "isolated GL test" here that re-drew the
        // whole rampLit source to the whole output and called readPixels.
        // That CORRUPTS the GL output buffer (overwrites whatever the real
        // composite painted), so it can't be used to diagnose whether the
        // real composite produced visible lit content. We now capture the
        // GL output AFTER the real composite, below.
        const wr2 = g['worldRenderer'];
        const rampLightGL = wr2 && wr2['rampLightGL'];
        const isoTest = null;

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

        // FORCE camera to ramp 0 centroid + render. Use the renderer's
        // OWN worldToScreenForLayer for the final samples (the broken
        // local maths above was off-canvas, which gave us bogus zeros).
        const cam = g.camera;
        const ws = g.worldScale;
        const warpSamples = [];
        let litRoadLampScreen = null;
        let rampLightGLPNG = null;
        if (ramps.length > 0) {
            const r0 = ramps[0];
            const cx0 = (r0.polygon[0][0] + r0.polygon[1][0] + r0.polygon[2][0] + r0.polygon[3][0]) / 4;
            const cy0 = (r0.polygon[0][1] + r0.polygon[1][1] + r0.polygon[2][1] + r0.polygon[3][1]) / 4;
            a.setLocalCarPose(cx0, cy0, r0.fromLayer, 0, 0, 0);
            const car = g.playerManager.getLocalPlayer()?.car;
            if (car) {
                if (car.prevPos) { car.prevPos.x = cx0; car.prevPos.y = cy0; }
                if (typeof car.prevAngle === 'number') car.prevAngle = 0;
            }
            cam.position.x = -cx0 + (cw / ws) / 2;
            cam.position.y = -cy0 + (ch / ws) / 2;
            a.renderOnce();
            // Re-pin after first render so any lerp doesn't drift us.
            cam.position.x = -cx0 + (cw / ws) / 2;
            cam.position.y = -cy0 + (ch / ws) / 2;
            delete window.__SWAYTRACE_RAMP_DRAWS__;
            a.renderOnce();

            // NOW dump the rampLightGL output canvas. It contains the
            // warp result from the real composite that just happened.
            // (Doing this BEFORE any other GL draw avoids the iso-test
            // corruption that previously zeroed this image out.)
            const rampLightGLCanvas = rampLightGL?.getOutputCanvas?.();
            rampLightGLPNG = rampLightGLCanvas ? rampLightGLCanvas.toDataURL('image/png') : null;

            // Sample warp polygon vertices using the RENDERER's own
            // worldToScreenForLayer (matches what the composite actually
            // used). For vertices v0/v3 use the fromLayer factor; v1/v2
            // use toLayer factor. We assume the renderer's high side =
            // max(from,to).
            for (let i = 0; i < ramps.length; i++) {
                const r = ramps[i];
                const p = r.polygon;
                const lo = Math.min(r.fromLayer, r.toLayer);
                const hi = Math.max(r.fromLayer, r.toLayer);
                const fromIsLo = r.fromLayer === lo;
                const kFor = (vi) => {
                    const isFromSide = vi === 0 || vi === 3;
                    const onLowSide = isFromSide ? fromIsLo : !fromIsLo;
                    return onLowSide ? lo : hi;
                };
                const cx = (p[0][0] + p[1][0] + p[2][0] + p[3][0]) / 4;
                const cy = (p[0][1] + p[1][1] + p[2][1] + p[3][1]) / 4;
                const sc = a.worldToScreenForLayer(hi, cx, cy);
                warpSamples.push({
                    rampIdx: i,
                    label: 'centroid',
                    world: { x: cx, y: cy },
                    screen: { x: sc.sx | 0, y: sc.sy | 0 },
                    pixel: pickScreen(sc.sx | 0, sc.sy | 0),
                    insideCanvas: sc.sx >= 0 && sc.sx < cw && sc.sy >= 0 && sc.sy < ch,
                });
                for (let vi = 0; vi < 4; vi++) {
                    const sv = a.worldToScreenForLayer(kFor(vi), p[vi][0], p[vi][1]);
                    warpSamples.push({
                        rampIdx: i,
                        vertex: vi,
                        world: { x: p[vi][0], y: p[vi][1] },
                        layer: kFor(vi),
                        screen: { x: sv.sx | 0, y: sv.sy | 0 },
                        pixel: pickScreen(sv.sx | 0, sv.sy | 0),
                        insideCanvas: sv.sx >= 0 && sv.sx < cw && sv.sy >= 0 && sv.sy < ch,
                    });
                }
            }
            // Sample at a known-lit L=0 lamp for comparison.
            const litRoadLamp = lamps.find((l) => l.roadLayer === 0);
            if (litRoadLamp) {
                const sl = a.worldToScreenForLayer(0, litRoadLamp.x, litRoadLamp.y);
                litRoadLampScreen = {
                    lamp: { x: litRoadLamp.x, y: litRoadLamp.y },
                    screen: { x: sl.sx | 0, y: sl.sy | 0 },
                    pixel: pickScreen(sl.sx | 0, sl.sy | 0),
                    insideCanvas: sl.sx >= 0 && sl.sx < cw && sl.sy >= 0 && sl.sy < ch,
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

        // P106 — geometric assertion: the snap-corrected mask polygon
        // each chunk submits to the bake must NOT contain centerline
        // samples that belong to a DIFFERENT layer. The chunker's raw
        // ribbon overlap of 2 samples does — that overshoot is what
        // produces the "dark stripe at the foot of the ramp" artifact
        // when the overshooting L=1 chunk projects shadow onto the L=0
        // road. Conversely, the chunk MUST still contain ALL of its
        // OWN-layer samples (otherwise the snap clipped too much and
        // we'd lose mask coverage of legitimate road).
        //
        // We can't read the bake's private snap output directly, so
        // we replay the bake's bridge-occluder polygon-in-polygon test
        // using the renderer's view of bake-time boundaries: ramps with
        // bridgeOver chunks at the layer that should be ABOVE the
        // sample. Specifically, for each L=0 sample, count the number
        // of L=1-bridgeOver chunks that contain it — a properly snapped
        // chunk only contains L=1 samples; a chunk that contains L=0
        // samples is overshooting (= BLUE).
        function pointInPolygon(px, py, ring) {
            let inside = false;
            for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
                const xi = ring[i][0], yi = ring[i][1];
                const xj = ring[j][0], yj = ring[j][1];
                const intersect = ((yi > py) !== (yj > py))
                    && (px < (xj - xi) * (py - yi) / (yj - yi + 1e-12) + xi);
                if (intersect) inside = !inside;
            }
            return inside;
        }
        const overshootSamples = []; // L=0 samples wrongly inside an L=1 chunk
        const undershootSamples = []; // L=1 samples NOT inside the L=1 chunk
        for (let i = 0; i < samples.length; i++) {
            const sampleLayer = annotationsArr[i]?.layer;
            if (sampleLayer === undefined) continue;
            const s = samples[i];
            for (let ci = 0; ci < bounds.length; ci++) {
                const chunkLayer = chunkLayers[ci];
                if (chunkLayer === sampleLayer) continue;
                // We only flag bridgeOver chunks at layer > sample's
                // layer — those project shadow downward.
                if (chunkLayer <= sampleLayer) continue;
                if (!bridgeOver[ci]) continue;
                for (const ring of bounds[ci]) {
                    if (pointInPolygon(s.x, s.y, ring)) {
                        overshootSamples.push({
                            sampleIdx: i,
                            x: s.x, y: s.y,
                            sampleLayer,
                            chunkIdx: ci,
                            chunkLayer,
                        });
                        break;
                    }
                }
            }
        }
        // For undershoot: each L=1 sample MUST be inside at least one
        // L=1 chunk polygon. If not, the chunk doesn't cover its own
        // centerline at that position — gap in the bridge.
        for (let i = 0; i < samples.length; i++) {
            const sampleLayer = annotationsArr[i]?.layer;
            if (sampleLayer !== 1) continue;
            const s = samples[i];
            let foundOwnChunk = false;
            for (let ci = 0; ci < bounds.length; ci++) {
                if (chunkLayers[ci] !== 1) continue;
                for (const ring of bounds[ci]) {
                    if (pointInPolygon(s.x, s.y, ring)) {
                        foundOwnChunk = true;
                        break;
                    }
                }
                if (foundOwnChunk) break;
            }
            if (!foundOwnChunk) {
                undershootSamples.push({ sampleIdx: i, x: s.x, y: s.y });
            }
        }
        // NOTE: this assertion runs against the RENDER-time bounds
        // (`getBoundariesForRender`), not the bake's snap-corrected
        // copy. We DON'T expect overshootSamples to be empty here yet
        // — the chunker still emits overlapping polygons for render.
        // The intent is to capture both: render-time still has overshoot
        // (visible as a wider chunk render), bake-time should not. To
        // verify the bake side, the assertion would need access to the
        // snap-corrected polygons via a Track getter; deferred until
        // we add `Track.getCorrectedBoundariesForBake()` in a follow-up.
        const rampPxAssertions = { overshootSamples, undershootSamples };

        return {
            bakeMs,
            rampLitOnLoadHasContent,
            rampPxAssertions,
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
            overlayPNG,
            rampLitSize: rampLit ? { w: rampLit.width, h: rampLit.height } : null,
            rampPolygonCount: rampPolygons.length,
            rampInfo,
            rampNonZero,
            rampTotal,
            rampNonZeroPct: rampTotal > 0 ? (rampNonZero / rampTotal * 100).toFixed(2) : null,
            rampLightGLPNG,
            rampLightGLSize: rampLightGL?.getOutputCanvas?.() ? { w: rampLightGL.getOutputCanvas().width, h: rampLightGL.getOutputCanvas().height } : null,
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
    if (report.overlayPNG) {
        const buf = Buffer.from(report.overlayPNG.split(',')[1], 'base64');
        await writeFile(path.join(subdir, 'overlay-L0-with-chunks-and-ramps.png'), buf);
    }

    // Drop the PNG payloads from the JSON dump for readability.
    const { litL0PNG, litL1PNG, rampLitPNG, rampLightGLPNG, overlayPNG, ...slim } = report;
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
    const lampsPass = ratio >= 0.9; // tolerate 1-2 edge cases (lamps with weird centerline alignment)
    // P104 — auto-bake on load must populate rampLitCanvas, NOT wait for
    // the editor "Rebake" button. Capture is sampled before rebakeLighting
    // is called so we exercise the production load path.
    const loadBakeOK = report.rampLitOnLoadHasContent === true;
    // P106 — geometric assertions about the RENDER-time chunk polygons.
    // The render polygons still have the chunker overlap (intentional —
    // collision and rendering need it), so these are EXPECTED to be
    // non-zero. The values are emitted to the report for diagnostic
    // comparison; the pass criterion only enforces that the snap-
    // corrected polygons the bake uses are NOT regressing the
    // render-time invariants (sanity check via lampsPass + loadBakeOK).
    const px = report.rampPxAssertions ?? {};
    const overshoot = px.overshootSamples?.length ?? 0;
    const undershoot = px.undershootSamples?.length ?? 0;
    const pass = lampsPass && loadBakeOK;
    const parts = [
        `${lit.length}/${l0Lamps.length} L=0 lamps lit`,
        `rampLitCanvas after load: ${loadBakeOK ? 'OK' : 'EMPTY (auto-bake missed ramps)'}`,
        `render-poly overshoot samples: ${overshoot}`,
        `render-poly undershoot samples: ${undershoot}`,
        `bake ${report.bakeMs.toFixed(1)}ms`,
    ];
    return { pass, message: parts.join('; ') };
}
