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

        // E39.1 — BLUE dark-stripe detector. For each ramp, walk 20
        // world units past the ramp's L=0-side near edge along the
        // tangent (into the L=0 area), and sample the L=0 lit canvas
        // alpha. If alpha=0 there, the chunk's lit mask ends BEFORE
        // the ramp polygon, creating a visible dark stripe = BLUE bug.
        // Threshold: ANY ramp with alpha=0 at its L=0 foot = bug present.
        const rampFootSamples = [];
        for (let i = 0; i < rampPolygons.length; i++) {
            const r = rampPolygons[i];
            const p = r.polygon;
            // L=0 side = the side whose layer is the smaller value
            // (fromLayer goes up to toLayer for an "up" ramp; the L=0
            // side is whichever side has the lower layer).
            // buildSeamPolygon vertex order: v0/v3 = from-side (low),
            // v1/v2 = to-side (high). For wh00p ramps fromLayer < toLayer
            // so the from-side IS the L=0 side.
            const isFromLow = r.fromLayer < r.toLayer;
            const lowV0 = isFromLow ? p[0] : p[1];
            const lowV3 = isFromLow ? p[3] : p[2];
            const highV1 = isFromLow ? p[1] : p[0];
            const highV2 = isFromLow ? p[2] : p[3];
            const lowMidX = (lowV0[0] + lowV3[0]) * 0.5;
            const lowMidY = (lowV0[1] + lowV3[1]) * 0.5;
            const highMidX = (highV1[0] + highV2[0]) * 0.5;
            const highMidY = (highV1[1] + highV2[1]) * 0.5;
            // Tangent points FROM low side TO high side.
            const tx = highMidX - lowMidX;
            const ty = highMidY - lowMidY;
            const tlen = Math.hypot(tx, ty) || 1;
            const utx = tx / tlen;
            const uty = ty / tlen;
            // Walk 20 units PAST the low-side mid IN THE OPPOSITE
            // direction (into the L=0 road area).
            const sampleD = 20;
            const footX = lowMidX - utx * sampleD;
            const footY = lowMidY - uty * sampleD;
            const litPixel = pickPixel(litL0, footX, footY);
            // Layer at this point — if it's actually on L=0 road
            // geometrically, the lit canvas should have alpha.
            const layerHere = track.geoLayerAt?.(footX, footY);
            // Is the foot point inside the L=0 chunk polygon? If yes,
            // the chunker extends to the foot but bake mask doesn't.
            // If no, the chunker's overlap is still too short.
            function pip(wx, wy, ring) {
                let inside = false;
                for (let i2 = 0, j2 = ring.length - 1; i2 < ring.length; j2 = i2++) {
                    const xi = ring[i2][0], yi = ring[i2][1];
                    const xj = ring[j2][0], yj = ring[j2][1];
                    if (((yi > wy) !== (yj > wy)) && (wx < (xj - xi) * (wy - yi) / (yj - yi || 1e-9) + xi)) {
                        inside = !inside;
                    }
                }
                return inside;
            }
            let footInsideL0Chunk = false;
            for (let ci = 0; ci < bounds.length; ci++) {
                if (chunkLayers[ci] !== 0) continue;
                for (const ring of bounds[ci]) {
                    if (pip(footX, footY, ring)) { footInsideL0Chunk = true; break; }
                }
                if (footInsideL0Chunk) break;
            }
            // Scan a strip OUTWARD from the ramp's L=0 edge to see if
            // alpha drops sharply (mask clip) or gradually (lamp falloff).
            const strip = [];
            for (let d = -10; d <= 80; d += 10) {
                const wx = lowMidX - utx * d;
                const wy = lowMidY - uty * d;
                const px = pickPixel(litL0, wx, wy);
                strip.push({ d, a: px?.a ?? 0 });
            }
            rampFootSamples.push({
                rampIdx: i,
                fromLayer: r.fromLayer,
                toLayer: r.toLayer,
                lowSideMid: { x: +lowMidX.toFixed(1), y: +lowMidY.toFixed(1) },
                footWorld: { x: +footX.toFixed(1), y: +footY.toFixed(1) },
                sampleD,
                layerAtFoot: layerHere,
                footInsideL0Chunk,
                litCanvasPixel: litPixel,
                hasLitAlpha: (litPixel?.a ?? 0) > 0,
                strip,
            });
        }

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

        // ---------- E38.1 diagnostic overlays ----------

        // (A) overlay-night-shadows.png — over the L=0 lit canvas, draw
        // the BAKE-time per-lamp shadow projection for each L=1 bridgeOver
        // occluder. PointLightGL.projectShadowVertex projects each
        // caster vertex along the lamp → caster ray onto the receiver
        // plane:
        //     t = (lamp.z - recvZ) / (lamp.z - caster.z)
        //     proj = lamp + t * (caster - lamp)
        // Receiver = L=0 (Z=0). Lamp Z = lamp.roadLayer*50 + lamp.bulbHeight.
        // Caster Z = occluder layer * 50. One projected polygon PER lamp
        // PER occluder. Colour-coded per lamp.
        let nightShadowsOverlayPNG = null;
        if (litL0 && wr) {
            const ov = document.createElement('canvas');
            ov.width = litL0.width; ov.height = litL0.height;
            const oc = ov.getContext('2d');
            if (oc) {
                oc.fillStyle = 'rgb(20, 20, 30)';
                oc.fillRect(0, 0, ov.width, ov.height);
                oc.drawImage(litL0, 0, 0);
                const sxScale = ov.width / wr.w;
                const syScale = ov.height / wr.h;
                const W2S = (wx, wy) => [(wx - wr.x) * sxScale, (wy - wr.y) * syScale];
                // L=0 chunk outlines (light yellow, thin) for orientation
                oc.lineWidth = 1;
                oc.strokeStyle = 'rgba(255, 255, 120, 0.45)';
                for (let i = 0; i < bounds.length; i++) {
                    if (chunkLayers[i] !== 0) continue;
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
                // Build occluder list = L=1 bridgeOver chunks.
                const occluders = [];
                for (let i = 0; i < bounds.length; i++) {
                    const L = chunkLayers[i];
                    if (L <= 0) continue;
                    if (!bridgeOver[i]) continue;
                    for (const ring of bounds[i]) {
                        if (ring.length < 3) continue;
                        occluders.push({ L, ring });
                    }
                }
                // For each lamp at receiverLayer <= 0 that can illuminate
                // L=0, project each occluder onto L=0 plane.
                const palette = ['#ff5050', '#50d0ff', '#ffd050', '#a0ff70', '#ff80f0', '#80ffd0', '#ffaa60', '#a0a0ff'];
                for (let li = 0; li < lamps.length; li++) {
                    const l = lamps[li];
                    // Only lamps whose roadLayer is at or above receiver L=0 contribute
                    if (l.roadLayer < 0) continue;
                    const lampZ = l.roadLayer * 50 + l.bulbHeight;
                    const color = palette[li % palette.length];
                    oc.fillStyle = color + '40'; // semi-transparent fill
                    oc.strokeStyle = color + 'ff';
                    oc.lineWidth = 1.5;
                    // Mark lamp position with a small disc
                    const [lsx, lsy] = W2S(l.x, l.y);
                    oc.beginPath();
                    oc.arc(lsx, lsy, 3, 0, Math.PI * 2);
                    oc.fill();
                    oc.beginPath();
                    oc.arc(lsx, lsy, 3, 0, Math.PI * 2);
                    oc.stroke();
                    for (const occ of occluders) {
                        const casterZ = occ.L * 50;
                        if (casterZ >= lampZ) continue; // can't shadow if caster at/above lamp
                        if (casterZ <= 0) continue;     // receiver is at 0; need caster above 0
                        const denom = lampZ - casterZ;
                        // Distance check — lamp halo shouldn't even reach
                        // this occluder if the bbox is fully outside radius.
                        let inRange = false;
                        for (const v of occ.ring) {
                            if (Math.hypot(v[0] - l.x, v[1] - l.y) <= l.radius + 200) { inRange = true; break; }
                        }
                        if (!inRange) continue;
                        // Project each caster vertex onto Z=0 plane.
                        const proj = occ.ring.map(v => {
                            const t = lampZ / denom; // recvZ=0
                            return [
                                l.x + t * (v[0] - l.x),
                                l.y + t * (v[1] - l.y),
                            ];
                        });
                        oc.beginPath();
                        const [px0, py0] = W2S(proj[0][0], proj[0][1]);
                        oc.moveTo(px0, py0);
                        for (let j = 1; j < proj.length; j++) {
                            const [px, py] = W2S(proj[j][0], proj[j][1]);
                            oc.lineTo(px, py);
                        }
                        oc.closePath();
                        oc.fill();
                        oc.stroke();
                    }
                }
                nightShadowsOverlayPNG = ov.toDataURL('image/png');
            }
        }

        // (B) surface-mask-L0.png — alpha channel of the L=0 surface
        // canvas (WorldRenderer.layerCanvases.get(0)). This is what
        // drawShadowsForReceiver clips its projected polygons against
        // via `destination-in`. If a region is alpha=0 here, daylight
        // bridge shadow CANNOT paint into it regardless of how big the
        // projected polygon is.
        const surfaceL0DataURL = a.dumpLayerSurfaceCanvas?.(0) ?? null;

        // (C) overlay-day-bridge-shadow.png — switch to noon, place the
        // camera over an L=1 bridge crossing, capture a composite shot,
        // then reproduce ShadowRenderer.drawShadowsForReceiver's
        // projection math (sx=sin a/elev, sy=-cos a/elev, offset =
        // (cLayer-L)*HEIGHT_PER_LAYER) for each L=1 chunk and overlay
        // the projected silhouette over the composite.
        let dayCompositePNG = null;
        let dayOverlayPNG = null;
        let dayBridgeMeta = null;
        let noonShadowStats = null;
        // Find a bridge centroid to focus on.
        let bridgeCx = null, bridgeCy = null, bridgeRingForOverlay = null;
        for (let i = 0; i < bounds.length; i++) {
            if (chunkLayers[i] !== 1 || !bridgeOver[i]) continue;
            const ring = bounds[i][0];
            if (!ring || ring.length < 3) continue;
            let mx = 0, my = 0;
            for (const v of ring) { mx += v[0]; my += v[1]; }
            bridgeCx = mx / ring.length;
            bridgeCy = my / ring.length;
            bridgeRingForOverlay = ring;
            break;
        }
        if (bridgeCx !== null && bridgeCy !== null) {
            a.setTimeOfDay(0.5); // noon
            // Park the local car on a sane L=0 spot for the camera, but
            // override cam.position so the bridge is centred regardless
            // of where the car sits.
            const cwN = screenCanvas?.width ?? 0;
            const chN = screenCanvas?.height ?? 0;
            const wsN = g.worldScale;
            const camN = g.camera;
            // Eight settle frames so day-cycle / fade EMAs converge.
            for (let i = 0; i < 8; i++) a.renderOnce();
            camN.position.x = -bridgeCx + (cwN / wsN) / 2;
            camN.position.y = -bridgeCy + (chN / wsN) / 2;
            // Repin a few times to defeat any camera lerp.
            for (let i = 0; i < 4; i++) {
                a.renderOnce();
                camN.position.x = -bridgeCx + (cwN / wsN) / 2;
                camN.position.y = -bridgeCy + (chN / wsN) / 2;
            }
            a.renderOnce();
            // Composite screenshot via main canvas readback.
            const screenCanvas2 = document.querySelector('#sketch-holder canvas');
            if (screenCanvas2) {
                dayCompositePNG = screenCanvas2.toDataURL('image/png');
            }
            // Capture per-layer shadow stats from the noon render. If
            // hasStaticCaster/added are FALSE at L=0 for wh00p, the
            // shadow pass is early-exiting or producing no polygons.
            const wrShadow = g.worldRenderer;
            noonShadowStats = wrShadow?.getLastShadowStats?.() ?? null;
            // Build the overlay: copy composite, then draw the projected
            // L=1 chunk silhouette (red) + L=0 surface mask alpha as
            // a transparent blue tint.
            if (screenCanvas2 && bridgeRingForOverlay) {
                const ovD = document.createElement('canvas');
                ovD.width = screenCanvas2.width;
                ovD.height = screenCanvas2.height;
                const oc = ovD.getContext('2d');
                if (oc) {
                    oc.drawImage(screenCanvas2, 0, 0);
                    // Recreate the runtime projection math.
                    const lightState = a.getLightState?.();
                    if (lightState) {
                        const lightAngleRad = lightState.angle * Math.PI / 180;
                        const elev = Math.max(0.1, Math.min(1, lightState.elevation));
                        const projSx = Math.sin(lightAngleRad) / elev;
                        const projSy = -Math.cos(lightAngleRad) / elev;
                        // HEIGHT_PER_LAYER hard-coded to match
                        // `src/render/geometry.ts:13` — bumping it there
                        // means bumping the constant here too.
                        const HPL = 50;
                        // Project each L=1 chunk by (1-0)*HPL = 50 units
                        // along sun dir. Draw red stroke for the projected
                        // silhouette, dark red for the base footprint.
                        for (let i = 0; i < bounds.length; i++) {
                            if (chunkLayers[i] !== 1) continue;
                            const offX = projSx * 1 * HPL;
                            const offY = projSy * 1 * HPL;
                            for (const ring of bounds[i]) {
                                if (ring.length < 3) continue;
                                // Base footprint (where the bridge actually sits at L=1)
                                oc.lineWidth = 1.5;
                                oc.strokeStyle = 'rgba(80, 0, 0, 0.9)';
                                oc.beginPath();
                                const s0 = a.worldToScreenForLayer(0, ring[0][0], ring[0][1]);
                                oc.moveTo(s0.sx, s0.sy);
                                for (let j = 1; j < ring.length; j++) {
                                    const sj = a.worldToScreenForLayer(0, ring[j][0], ring[j][1]);
                                    oc.lineTo(sj.sx, sj.sy);
                                }
                                oc.closePath();
                                oc.stroke();
                                // Projected silhouette
                                oc.lineWidth = 2;
                                oc.strokeStyle = 'rgba(255, 60, 60, 1.0)';
                                oc.fillStyle = 'rgba(255, 60, 60, 0.25)';
                                oc.beginPath();
                                const p0 = a.worldToScreenForLayer(0, ring[0][0] + offX, ring[0][1] + offY);
                                oc.moveTo(p0.sx, p0.sy);
                                for (let j = 1; j < ring.length; j++) {
                                    const pj = a.worldToScreenForLayer(0, ring[j][0] + offX, ring[j][1] + offY);
                                    oc.lineTo(pj.sx, pj.sy);
                                }
                                oc.closePath();
                                oc.fill();
                                oc.stroke();
                            }
                        }
                        const offTotal = Math.hypot(projSx * HPL, projSy * HPL);
                        // Bridge bbox to find the "outside" edge along sun dir.
                        let bMinX = Infinity, bMinY = Infinity, bMaxX = -Infinity, bMaxY = -Infinity;
                        for (const v of bridgeRingForOverlay) {
                            if (v[0] < bMinX) bMinX = v[0];
                            if (v[1] < bMinY) bMinY = v[1];
                            if (v[0] > bMaxX) bMaxX = v[0];
                            if (v[1] > bMaxY) bMaxY = v[1];
                        }
                        dayBridgeMeta = {
                            lightState,
                            projSx: +projSx.toFixed(3),
                            projSy: +projSy.toFixed(3),
                            shadowOffsetUnits: +offTotal.toFixed(1),
                            bridgeCentroid: { x: bridgeCx, y: bridgeCy },
                            bridgeBBox: { minX: bMinX, minY: bMinY, maxX: bMaxX, maxY: bMaxY,
                                w: +(bMaxX - bMinX).toFixed(1), h: +(bMaxY - bMinY).toFixed(1) },
                            samplesAlongProjection: [],
                            sampleAtRoadOffAxis: null,
                        };
                        // Quantitative check: walk along the projection
                        // axis FROM the bridge centroid OUTWARD in
                        // half-offset steps. The first samples are inside
                        // the bridge polygon area (where the L=0 surface
                        // mask has a notch and the shadow is correctly
                        // hidden by the bridge anyway). Samples past the
                        // bridge's leading edge should land on visible
                        // L=0 road that the shadow extends onto and need
                        // to be measurably darker than off-axis road.
                        const nudx = projSx / Math.hypot(projSx, projSy);
                        const nudy = projSy / Math.hypot(projSx, projSy);
                        for (let k = 0; k <= 6; k++) {
                            const d = k * offTotal * 0.5; // 0, 0.5x, 1x, ... 3x
                            const wx = bridgeCx + nudx * d;
                            const wy = bridgeCy + nudy * d;
                            const sc = a.worldToScreenForLayer(0, wx, wy);
                            const px = pickScreen(sc.sx | 0, sc.sy | 0);
                            // Is this point inside the bridge polygon? (use ring point-in-poly)
                            const ring = bridgeRingForOverlay;
                            let inside = false;
                            for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
                                const xi = ring[i][0], yi = ring[i][1];
                                const xj = ring[j][0], yj = ring[j][1];
                                if (((yi > wy) !== (yj > wy)) && (wx < (xj - xi) * (wy - yi) / (yj - yi || 1e-9) + xi)) {
                                    inside = !inside;
                                }
                            }
                            dayBridgeMeta.samplesAlongProjection.push({
                                stepFactor: +(k * 0.5).toFixed(2),
                                worldOffset: +d.toFixed(1),
                                inBridgePoly: inside,
                                world: { x: +wx.toFixed(1), y: +wy.toFixed(1) },
                                screen: { sx: sc.sx | 0, sy: sc.sy | 0 },
                                pixel: px,
                            });
                        }
                        // Reference: 200 units PERPENDICULAR to sun dir
                        // (still on visible road, off the shadow strip).
                        const refW = { x: bridgeCx + nudy * 200, y: bridgeCy + (-nudx) * 200 };
                        const refSc = a.worldToScreenForLayer(0, refW.x, refW.y);
                        dayBridgeMeta.sampleAtRoadOffAxis = {
                            world: refW, screen: refSc,
                            pixel: pickScreen(refSc.sx | 0, refSc.sy | 0),
                        };
                        // Sweep the composite for the DARKEST road pixel
                        // anywhere on screen. If the bridge shadow lands
                        // visibly somewhere, this will catch it even when
                        // I can't analytically compute the shadow strip.
                        let darkestRoad = { lum: 999, x: 0, y: 0, pixel: null };
                        let roadCount = 0, roadLumSum = 0;
                        // Scan every 8th pixel; pure perf.
                        const ctxN = screenCanvas2.getContext('2d');
                        const imgN = ctxN.getImageData(0, 0, screenCanvas2.width, screenCanvas2.height).data;
                        for (let py = 0; py < screenCanvas2.height; py += 8) {
                            for (let px = 0; px < screenCanvas2.width; px += 8) {
                                const idx = (py * screenCanvas2.width + px) * 4;
                                const r = imgN[idx], g = imgN[idx + 1], b = imgN[idx + 2], al = imgN[idx + 3];
                                if (al < 200) continue;
                                // Road-color check: rgb close to ref grey (60,60,60).
                                // Allow ±25 component variance to include lamp-side / shadow.
                                if (Math.abs(r - 60) > 25 || Math.abs(g - 60) > 25 || Math.abs(b - 60) > 25) continue;
                                roadCount++;
                                const lum = r + g + b;
                                roadLumSum += lum;
                                if (lum < darkestRoad.lum) {
                                    darkestRoad = { lum, x: px, y: py, pixel: { r, g, b, a: al } };
                                }
                            }
                        }
                        dayBridgeMeta.roadScanSummary = {
                            pixelsScanned: roadCount,
                            avgLum: roadCount > 0 ? +(roadLumSum / roadCount).toFixed(1) : null,
                            darkestRoadPixel: darkestRoad.pixel,
                            darkestAt: { x: darkestRoad.x, y: darkestRoad.y },
                            darkestVsRefDelta: refSc && darkestRoad.pixel
                                ? +((60 * 3) - darkestRoad.lum).toFixed(0)
                                : null,
                        };
                    }
                    dayOverlayPNG = ovD.toDataURL('image/png');
                }
            }
            // Restore midnight for the rest of the probe.
            a.setTimeOfDay(0.0);
            a.rebakeLighting();
            for (let i = 0; i < 8; i++) a.renderOnce();
        }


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
            rampLitOnLoadHasContent,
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
            // E38.1 diagnostic captures
            nightShadowsOverlayPNG,
            surfaceL0DataURL,
            dayCompositePNG,
            dayOverlayPNG,
            dayBridgeMeta,
            noonShadowStats,
            // E39.1 BLUE detector
            rampFootSamples,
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
    // E38.1 — diagnostic overlays
    if (report.nightShadowsOverlayPNG) {
        const buf = Buffer.from(report.nightShadowsOverlayPNG.split(',')[1], 'base64');
        await writeFile(path.join(subdir, 'overlay-night-shadows.png'), buf);
    }
    if (report.surfaceL0DataURL) {
        const buf = Buffer.from(report.surfaceL0DataURL.split(',')[1], 'base64');
        await writeFile(path.join(subdir, 'surface-mask-L0.png'), buf);
    }
    if (report.dayCompositePNG) {
        const buf = Buffer.from(report.dayCompositePNG.split(',')[1], 'base64');
        await writeFile(path.join(subdir, 'composite-noon-bridge.png'), buf);
    }
    if (report.dayOverlayPNG) {
        const buf = Buffer.from(report.dayOverlayPNG.split(',')[1], 'base64');
        await writeFile(path.join(subdir, 'overlay-day-bridge-shadow.png'), buf);
    }

    // Drop the PNG payloads from the JSON dump for readability.
    const {
        litL0PNG, litL1PNG, rampLitPNG, rampLightGLPNG, overlayPNG,
        nightShadowsOverlayPNG, surfaceL0DataURL, dayCompositePNG, dayOverlayPNG,
        ...slim
    } = report;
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
    // E38.3 — at noon, the L=1 bridge shadow must visibly darken some
    // L=0 road pixels. Catches the broken-cast regression where
    // ShadowRenderer treated every chunk as L=0 (no projection geometry
    // at all). Threshold: darkest L=0 road pixel must be ≥40 lum darker
    // than the reference road (60,60,60 lum=180). 40 lum delta = bridge
    // shadow is visibly present somewhere in the camera frame.
    const scan = report.dayBridgeMeta?.roadScanSummary;
    const dayShadowDelta = scan?.darkestVsRefDelta ?? 0;
    const dayShadowPass = dayShadowDelta >= 40;
    // E39.2 — every ramp's L=0-side foot (20u past the near edge along
    // tangent) must lie INSIDE the L=0 chunk polygon. If the foot is
    // outside the chunk, the chunker's overlap doesn't cover the ramp
    // seam edge → the lit-canvas mask has a gap at the ramp foot.
    //
    // Note: alpha=0 at the foot is NOT a bug — it just means no lamp
    // halo reaches that XY (lamp coverage, not chunker mask). We check
    // chunk containment instead, since that's what the E39.2 chunker
    // overlap fix actually changes.
    const feet = report.rampFootSamples ?? [];
    const insideChunk = feet.filter(f => f.footInsideL0Chunk).length;
    const rampFootPass = feet.length === 0 || insideChunk === feet.length;
    const pass = lampsPass && loadBakeOK && dayShadowPass && rampFootPass;
    const parts = [
        `${lit.length}/${l0Lamps.length} L=0 lamps lit`,
        `rampLitCanvas after load: ${loadBakeOK ? 'OK' : 'EMPTY (auto-bake missed ramps)'}`,
        `noon bridge shadow: darkest road pixel ${dayShadowDelta} lum below ref (${dayShadowPass ? 'OK' : 'MISSING'})`,
        `ramp feet inside L=0 chunk (E39.2): ${insideChunk}/${feet.length} (${rampFootPass ? 'OK' : 'CHUNK MASK GAP'})`,
        `bake ${report.bakeMs.toFixed(1)}ms`,
    ];
    return { pass, message: parts.join('; ') };
}
