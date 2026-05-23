/**
 * Probe: reproduces the user's "hard cut at bridge boundary" complaint.
 *
 * Drive a vivid trail across a layer-0 → layer-1 → layer-0 transition
 * (one ramp on, one ramp off the bridge), force many wash cycles, then
 * sample the composite along the path. The user reports trails visible
 * on layer-0 portions and INVISIBLE on the layer-1 portion. Hard cut at
 * the boundary.
 *
 * Pass criteria:
 *   - composite at off-bridge stamp XY: distinguishable from background
 *   - composite at on-bridge stamp XY: distinguishable from bridge grey
 *   - difference in distinguishability between on/off bridge < 2x
 *     (no hard cut)
 */

const TRACK_ID = 'custom_qceju9r0v';

function dist(a, b) {
    return Math.sqrt(Math.pow(a.r - b.r, 2) + Math.pow(a.g - b.g, 2) + Math.pow(a.b - b.b, 2));
}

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

        // Find a layer-1 contiguous run with layer-0 samples on both sides.
        let onStart = -1, onEnd = -1;
        for (let i = 0; i < samples.length; i++) {
            if (annotations[i].layer === 1) {
                if (onStart < 0) onStart = i;
                onEnd = i;
            }
        }
        if (onStart < 0) return { error: 'no layer-1 samples' };

        // Path covers samples around the layer-0 → layer-1 → layer-0 transition.
        const startI = Math.max(0, onStart - 10);
        const endI = Math.min(samples.length - 1, onEnd + 10);
        const pathIndices = [];
        for (let i = startI; i <= endI; i++) pathIndices.push(i);

        // Drive: at each sample, emit a stamp using realistic-ish drift color
        // (warm yellow-orange that's distinct from grey).
        const stamps = pathIndices.map((i, k) => ({
            x: samples[i].x, y: samples[i].y,
            angle: 0, weight: 40,
            h: 30 + (k * 3) % 360,   // warm rotating hue
            s: 90, b: 55,             // saturated medium lightness
            overscore: false, a: 0.7,
            layer: annotations[i].layer,
            tMs: performance.now() + k,
        }));
        a.pushTrailStamps(stamps);

        // Render once so stamps are drained from pending → trails canvases.
        // We need the local car ON layer 1 so layer alphas settle naturally.
        const midSample = samples[pathIndices[Math.floor(pathIndices.length / 2)]];
        a.setLocalCarPose(midSample.x, midSample.y, 1, 0, 1, 0);
        a.setCameraTarget(midSample.x, midSample.y);
        for (let f = 0; f < 5; f++) a.renderOnce();

        // Force many wash cycles using the runtime's mechanism (fadeOut).
        const trailsByLayer = g['trailsByLayer'];
        const WASH_CYCLES = 20;
        for (let n = 0; n < WASH_CYCLES; n++) {
            for (const [, tc] of trailsByLayer) tc.fadeOut(0.04);
        }

        // Move the local car away so its sprite doesn't cover the samples
        // we're about to read. Keep camera on the path.
        a.setLocalCarPose(midSample.x + 150, midSample.y + 150, 1, 0, 0, 0);
        a.setCameraTarget(midSample.x, midSample.y);
        for (let f = 0; f < 60; f++) a.renderOnce(); // let alphas settle

        // Now sample composite + per-layer pixels along the path.
        // Filter to IN-VIEW samples — those whose screen coords fall inside
        // the canvas, so the composite pixel is real (not a black pixel
        // outside the canvas).
        const canvas = g['ctx'].canvas;
        const ws = g['worldScale'] ?? 1;
        const cam = g['camera'].position;
        const inView = (wx, wy) => {
            const sx = Math.round((wx + cam.x) * ws);
            const sy = Math.round((wy + cam.y) * ws);
            return sx >= 0 && sy >= 0 && sx < canvas.width && sy < canvas.height;
        };
        const results = pathIndices
            .filter(i => inView(samples[i].x, samples[i].y))
            .map(i => {
                const s = samples[i];
                // E15 — composite sampled at the sample's OWN layer factor.
                // Per-layer source canvases are unchanged (they're at
                // world coords), so samplePixelLayer/Trails stay 1:1.
                return {
                    i, x: Math.round(s.x), y: Math.round(s.y),
                    layer: annotations[i].layer,
                    bridgeOver: annotations[i].bridgeOver,
                    composite: a.samplePixelCompositeForLayer(annotations[i].layer, s.x, s.y),
                    trails0: a.samplePixelTrails(0, s.x, s.y),
                    trails1: a.samplePixelTrails(1, s.x, s.y),
                    surface0: a.samplePixelLayer(0, s.x, s.y),
                    surface1: a.samplePixelLayer(1, s.x, s.y),
                };
            });
        return {
            washCycles: WASH_CYCLES,
            layerAlphas: a.getLayerAlphas(),
            results,
            compositePng: a.dumpComposite(),
            trails0Png: a.dumpTrailsCanvas(0),
            trails1Png: a.dumpTrailsCanvas(1),
        };
    }, { trackId: TRACK_ID });

    if (out.error) return { pass: false, message: out.error };

    const fs = await import('node:fs/promises');
    const path = await import('node:path');
    const writePng = (name, dataUrl) => {
        if (!dataUrl) return;
        const b64 = dataUrl.replace(/^data:image\/png;base64,/, '');
        return fs.writeFile(path.join(outDir, name), Buffer.from(b64, 'base64'));
    };
    await writePng('05-hard-cut.composite.png', out.compositePng);
    await writePng('05-hard-cut.trails-l0.png', out.trails0Png);
    await writePng('05-hard-cut.trails-l1.png', out.trails1Png);

    // For each sample, compute composite distance from the "bare road grey".
    // Bare road grey at the sample's actual layer = surface(layer) — usually
    // (60, 60, 60). Higher distance means trail is more visible.
    const visibility = out.results.map(r => {
        const baseGrey = r.layer === 1 ? r.surface1 : r.surface0;
        const ref = (baseGrey && baseGrey.a > 0) ? baseGrey : { r: 60, g: 60, b: 60 };
        const distFromBase = Math.sqrt(
            (r.composite.r - ref.r) ** 2 +
            (r.composite.g - ref.g) ** 2 +
            (r.composite.b - ref.b) ** 2
        );
        return { ...r, ref, distFromBase: +distFromBase.toFixed(1) };
    });

    const onBridge = visibility.filter(v => v.layer === 1);
    const offBridge = visibility.filter(v => v.layer === 0);
    const onAvg = onBridge.reduce((s, v) => s + v.distFromBase, 0) / Math.max(1, onBridge.length);
    const offAvg = offBridge.reduce((s, v) => s + v.distFromBase, 0) / Math.max(1, offBridge.length);

    const onVisible = onBridge.filter(v => v.distFromBase > 15);
    const offVisible = offBridge.filter(v => v.distFromBase > 15);
    const onRatio = onVisible.length / Math.max(1, onBridge.length);
    const offRatio = offVisible.length / Math.max(1, offBridge.length);

    const message = `after ${out.washCycles} wash cycles: on-bridge trail visibility ${(onRatio*100).toFixed(0)}% (avg dist ${onAvg.toFixed(1)}), off-bridge ${(offRatio*100).toFixed(0)}% (avg dist ${offAvg.toFixed(1)})`;

    // Pass: on-bridge trails should be at least 80% as visible as off-bridge.
    // Hard-cut would manifest as on near 0%, off near 100%.
    if (onRatio < offRatio * 0.8) {
        return {
            pass: false,
            message: `HARD CUT detected — ${message}. Sample on-bridge: ${JSON.stringify(onBridge[Math.floor(onBridge.length/2)])} off-bridge: ${JSON.stringify(offBridge[Math.floor(offBridge.length/2)])}`,
        };
    }
    return { pass: true, message };
}
