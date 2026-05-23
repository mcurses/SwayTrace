/**
 * Probe: the user's actual bug — "no trails visible at all" when driving
 * ON a bridge. Hypothesis: the trails-wash repeatedly paints the bridge
 * surface (grey) over the trails canvas at 10% alpha, so within seconds
 * of driving the trail paint becomes indistinguishable from the road.
 *
 * Method:
 *   1. Drive the local car along the bridge with vivid stamps.
 *   2. Force-tick many wash cycles (each cycle = >200 frames at the
 *      runtime; we shortcut by calling the wash directly).
 *   3. Sample composite pixels at the original stamp locations and
 *      assert that meaningful trail color remains visible.
 */

const TRACK_ID = 'custom_qceju9r0v';

export async function run({ page, outDir }) {
    const out = await page.evaluate((args) => {
        const a = window.__SWAYTRACE_AGENT__;
        const g = a.game;
        g.loadTrack(args.trackId);
        a.enterPlayMode();
        g.playerManager.ensureLocalPlayer(g.net.socketId, 'Probe', g.session?.carType || null, { x: 0, y: 0, angle: 0 });
        a.suspendRemoteInterp(true);
        a.setPaused(true);

        const samples = g.track['centerlineSamples'];
        const annotations = g.track['centerlineAnnotations'];

        const l1Idx = annotations.map((x, i) => x.layer === 1 ? i : -1).filter(i => i >= 0);
        const midIdx = l1Idx[Math.floor(l1Idx.length / 2)];

        // Drive a long path with vivid stamps along layer 1.
        const path = l1Idx.map(i => ({
            x: samples[i].x, y: samples[i].y, layer: 1,
            stampColor: { h: 320, s: 95, b: 55, a: 0.8 },
        }));
        a.simulateDrive(path, { forceRender: true });

        // Force N wash cycles by calling the trails overlayImage directly.
        // Each overlayImage paints surface(L) onto trails(L) at 10% alpha.
        // The bug: each wash dilutes existing trail paint toward road grey;
        // after many cycles the trail pixel approaches road grey (60,60,60)
        // and disappears against the bridge surface.
        const trailsByLayer = g['trailsByLayer'];
        const trackLayerCanvases = g['trackLayerCanvases'];
        const WASH_CYCLES = 10;
        for (let n = 0; n < WASH_CYCLES; n++) {
            for (const [layer, tc] of trailsByLayer) {
                const surf = trackLayerCanvases.get(layer);
                if (surf) tc.overlayImage(surf, 0.1);
            }
        }

        // Now settle on the bridge and render so the composite reflects the
        // post-wash trails state.
        const mid = samples[midIdx];
        a.setLocalCarPose(mid.x, mid.y, 1, 0, 1, 0);
        a.setCameraTarget(mid.x, mid.y);
        for (let f = 0; f < 60; f++) a.renderOnce();

        const compositePixels = path.map(p => ({
            x: Math.round(p.x), y: Math.round(p.y),
            pixel: a.samplePixelComposite(p.x, p.y),
        }));
        const trailCanvasPixels = path.map(p => ({
            x: Math.round(p.x), y: Math.round(p.y),
            pixel: a.samplePixelTrails(1, p.x, p.y),
        }));
        const layerAlphas = a.getLayerAlphas();
        return {
            washCycles: WASH_CYCLES,
            stampCount: path.length,
            compositePixels,
            trailCanvasPixels,
            layerAlphas,
            compositePng: a.dumpComposite(),
            trailsLayer1Png: a.dumpTrailsCanvas(1),
            surfaceLayer1Png: a.dumpLayerCanvas(1),
        };
    }, { trackId: TRACK_ID });

    const fs = await import('node:fs/promises');
    const path = await import('node:path');
    const writePng = (name, dataUrl) => {
        if (!dataUrl) return;
        const b64 = dataUrl.replace(/^data:image\/png;base64,/, '');
        return fs.writeFile(path.join(outDir, name), Buffer.from(b64, 'base64'));
    };
    await writePng('03-trails-survive-wash.composite.png', out.compositePng);
    await writePng('03-trails-survive-wash.trails-layer1.png', out.trailsLayer1Png);
    await writePng('03-trails-survive-wash.surface-layer1.png', out.surfaceLayer1Png);

    // After 10 wash cycles the trail color is intentionally diluted toward the
    // road grey, BUT it must still be DISTINGUISHABLE from pure bridge grey
    // (60,60,60) in the composite. The user spec: "trails stay distinguishable
    // from the bridge forever". Criterion: at least 30% of stamp pixels differ
    // from bridge grey by >10 in any channel.
    const distinct = out.compositePixels.filter(p => p.pixel && (
        Math.abs(p.pixel.r - 60) > 10 || Math.abs(p.pixel.g - 60) > 10 || Math.abs(p.pixel.b - 60) > 10
    ));
    const ratio = distinct.length / out.compositePixels.length;
    const trailSummary = out.trailCanvasPixels.slice(0, 3).map(p => p.pixel ? `(${p.pixel.r},${p.pixel.g},${p.pixel.b}/${p.pixel.a})` : 'null').join(', ');
    const compositeSummary = out.compositePixels.slice(0, 3).map(p => p.pixel ? `(${p.pixel.r},${p.pixel.g},${p.pixel.b})` : 'null').join(', ');
    const message = `${out.washCycles} wash cycles, ${distinct.length}/${out.compositePixels.length} stamps distinguishable from bridge grey (${(ratio*100).toFixed(0)}%). trails(1): ${trailSummary}. composite: ${compositeSummary}`;
    if (ratio < 0.3) {
        return { pass: false, message: `trails became indistinguishable from bridge grey: ${message}` };
    }
    return { pass: true, message };
}
