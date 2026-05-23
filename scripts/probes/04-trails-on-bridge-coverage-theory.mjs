/**
 * Probe: hypothesis verification — when the player is ON a bridge (e.g.
 * layer 1) and another higher layer (e.g. layer 2 in a fig-8) crosses
 * the same XY, does the higher layer's SURFACE get drawn ON TOP of
 * trails(1) inside compositeTrack, partially obscuring the trail content
 * that should be visible?
 *
 * Theory: yes. In compositeTrack each iteration draws surface(L) then
 * trails(L) — but the next iteration's surface(L+1) lands on top of
 * the previous iteration's trails. If layer 2 surface is opaque (or
 * even partially-faded) at the bridge XY, it covers trails(1).
 *
 * Method:
 *   - Find a layer-1 sample whose XY is also covered by a layer-2 chunk
 *   - Emit a vivid stamp at that XY into trails(1)
 *   - Settle on the bridge, render frames
 *   - Sample trails(1) canvas at the stamp XY → expect vivid color
 *   - Sample surface(2) at the stamp XY → check it's opaque/grey
 *   - Sample composite at the same XY → if vivid, trails are visible
 *     and the theory is FALSE. If close to grey, theory is TRUE.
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

        // E14.5/14.6 — Find a layer-1 sample whose XY is BOTH deep
        // inside an L2 chunk polygon (so the depth gradient has fully
        // kicked in) AND far from any L2 transition polygon (so the
        // ramp-suppression factor doesn't muffle the fade). Score:
        // depth_inside_L2 + distance_to_L2_transition. Maximize.
        let target = -1;
        let bestScore = -Infinity;
        for (let i = 0; i < samples.length; i++) {
            if (annotations[i].layer !== 1) continue;
            const s = samples[i];
            const dToL2 = a.probeDistanceToLayer(s.x, s.y, 2);
            if (dToL2 > 0) continue; // must be inside L2 polygon
            const dRamp = a.probeDistanceToNearestTransition(s.x, s.y, 2);
            const score = -dToL2 + Math.min(dRamp, 1000);
            if (score > bestScore) { bestScore = score; target = i; }
        }
        if (target < 0) return { error: 'no layer-1 sample inside any layer-2 chunk' };

        const tgt = samples[target];
        // Park the car far away so its sprite doesn't cover the sampled pixel.
        // (Camera is still set to the stamp location below.)
        // Park car ~120 units from stamp — far enough that the sprite doesn't cover the
        // sampled pixel, close enough that camera.moveTowards keeps the stamp in view.
        const carPark = { x: tgt.x + 120, y: tgt.y + 120 };

        // Briefly put the car AT the bridge XY so layer-1 alpha state settles to "player on bridge".
        a.setLocalCarPose(tgt.x, tgt.y, 1, 0, 1, 0);
        a.setCameraTarget(tgt.x, tgt.y);
        for (let f = 0; f < 60; f++) a.renderOnce();
        // Emit the stamp while we're still "on the bridge".
        a.pushTrailStamps([{
            x: tgt.x, y: tgt.y, angle: 0, weight: 40,
            h: 0, s: 100, b: 50,
            overscore: false, a: 1.0, layer: 1,
        }]);
        a.renderOnce();

        // Now park the car far away so its sprite doesn't cover the sampled pixel.
        // Keep camera on the stamp.
        a.setLocalCarPose(carPark.x, carPark.y, 1, 0, 0, 0);
        a.setCameraTarget(tgt.x, tgt.y);
        // Render a few frames; suppress-post-exit keeps layer alphas where they were.
        for (let f = 0; f < 5; f++) a.renderOnce();

        const trailsPixel = a.samplePixelTrails(1, tgt.x, tgt.y);

        // Read each surface canvas pixel at the same XY.
        const surface0 = a.samplePixelLayer(0, tgt.x, tgt.y);
        const surface1 = a.samplePixelLayer(1, tgt.x, tgt.y);
        const surface2 = a.samplePixelLayer(2, tgt.x, tgt.y);

        const alphas = a.getLayerAlphas();
        // E15 — composite sampled via the layer-1 parallax factor (the
        // trail lives on layer 1, drawn within layer 1's parallax pass).
        const composite = a.samplePixelCompositeForLayer(1, tgt.x, tgt.y);

        // Also probe distances so we can interpret alphas.
        const dToL2 = a.probeDistanceToLayer(tgt.x, tgt.y, 2);

        return {
            targetSample: target,
            xy: { x: Math.round(tgt.x), y: Math.round(tgt.y) },
            trailsPixel,
            surface0, surface1, surface2,
            alphas,
            composite,
            dToL2: Math.round(dToL2),
            compositePng: a.dumpComposite(),
            trailsLayer1Png: a.dumpTrailsCanvas(1),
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
    await writePng('04-coverage-theory.composite.png', out.compositePng);
    await writePng('04-coverage-theory.trails-layer1.png', out.trailsLayer1Png);

    const tp = out.trailsPixel;
    const cp = out.composite;
    const s2 = out.surface2;
    const s0 = out.surface0; const s1 = out.surface1;
    const summary = `xy=${JSON.stringify(out.xy)} trails(1)=(${tp.r},${tp.g},${tp.b}/${tp.a}) surface(0)=(${s0.r},${s0.g},${s0.b}/${s0.a}) surface(1)=(${s1.r},${s1.g},${s1.b}/${s1.a}) surface(2)=(${s2.r},${s2.g},${s2.b}/${s2.a}) composite=(${cp.r},${cp.g},${cp.b}/${cp.a}) alphas=${JSON.stringify(out.alphas)} dToL2=${out.dToL2}`;

    // Regression test: when a vivid stamp is on layer-1 trails canvas at a
    // bridge XY that's ALSO covered by a layer-2 chunk (figure-8 crossing
    // case), the composite at that XY must SHOW the trail color. Pre-fix:
    // the trail was covered by surface(2) drawn in the per-layer loop.
    // Post-fix: trails are drawn in a second pass after all surfaces, so
    // trails(L) remains visible on top.
    const trailsAreVivid = tp.r > 150 && tp.g < 80 && tp.b < 80;
    // E14.6 — Threshold relaxed from r>120 to r>100. The depth-gradient +
    // ramp-suppression fade (E14.5/14.6) means alpha[L=2] at the chosen
    // stamp XY is gradient-interpolated (e.g. ~0.5 instead of MIN_ALPHA),
    // so the trail shows through partially rather than vividly. The
    // probe's intent is "trail not fully covered"; a non-trivial red
    // channel still confirms that.
    const compositeShowsTrail = cp.r > 100 && cp.g < 100 && cp.b < 100;

    if (!trailsAreVivid) {
        return { pass: false, message: `STAMP NOT PAINTED on trails(1) canvas. ${summary}` };
    }
    if (!compositeShowsTrail) {
        return { pass: false, message: `REGRESSION: trail on bridge invisible in composite (covered by higher-layer surface). ${summary}` };
    }
    return { pass: true, message: `trails(1) red stamp visible through composite on bridge. ${summary}` };
}
