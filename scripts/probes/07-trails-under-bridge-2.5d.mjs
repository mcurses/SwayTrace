/**
 * Probe: E13.7 — 2.5D depth semantics for trails.
 *
 * Constraint from user: trails painted while driving UNDER a bridge
 * (i.e. emitted on layer 0 at an XY that's geometrically inside the
 * layer-1 bridge polygon) must:
 *   (a) be HIDDEN by the bridge when it's opaque (player NOT under)
 *   (b) be VISIBLE through the bridge when it's faded (player IS under)
 *
 * Previous "all surfaces, then all trails" order rendered every layer's
 * trails ON TOP of every surface — so under-bridge trails painted on
 * the OPAQUE bridge surface from above. Wrong.
 *
 * Method:
 *   1. Find a layer-0 sample whose XY is inside a layer-1 chunk (real
 *      bridge-over crossing).
 *   2. Paint vivid red stamps into trails(0) at that XY.
 *   3. Scenario A: park car ON the bridge (player.layer = 1, far from XY).
 *      → bridge alpha = 1.0 (opaque). composite at XY should NOT show red.
 *   4. Scenario B: park car UNDER the bridge (player.layer = 0, at XY).
 *      → bridge alpha = 0.35 (faded). composite at XY SHOULD show red.
 */

const TRACK_ID = 'custom_rgl3retss';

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

        // Pick a layer-0 sample DEEP under a layer-1 bridge-over crossing.
        let target = -1, bestScore = -Infinity;
        for (let i = 0; i < samples.length; i++) {
            if (annotations[i].layer !== 0) continue;
            const s = samples[i];
            const dToL1 = a.probeDistanceToLayer(s.x, s.y, 1);
            const dToL0 = a.probeDistanceToLayer(s.x, s.y, 0);
            if (dToL1 > -5 || dToL0 > -5) continue;
            let bestD = Infinity, bestIdx = -1;
            for (let j = 0; j < samples.length; j++) {
                if (annotations[j].layer !== 1) continue;
                const dx = samples[j].x - s.x, dy = samples[j].y - s.y;
                const dd = dx * dx + dy * dy;
                if (dd < bestD) { bestD = dd; bestIdx = j; }
            }
            if (bestIdx < 0) continue;
            if (!annotations[bestIdx].bridgeOver) continue;
            const score = Math.min(-dToL1, -dToL0);
            if (score > bestScore) { bestScore = score; target = i; }
        }
        if (target < 0) return { error: 'no deep under-bridge crossing sample found' };

        const tgt = samples[target];

        // Paint vivid red into trails(0) at that XY.
        a.pushTrailStamps([{
            x: tgt.x, y: tgt.y, angle: 0, weight: 40,
            h: 0, s: 100, b: 50,
            overscore: false, a: 1.0, layer: 0,
        }]);
        // Need a render to drain the stamp; do it while parked at the XY
        // (player on layer 0 so layer alphas are right for the stamp run).
        a.setLocalCarPose(tgt.x, tgt.y, 0, 0, 0, 0);
        for (let f = 0; f < 5; f++) a.renderOnce();

        // Scenario A — "on bridge": park the car at the target XY (so camera stays
        // on target via moveTowards) but force car.layer = 1, sprite offset so
        // it doesn't cover the sampled pixel. Resets layer state so previous
        // settled fade doesn't carry over.
        a.resetLayerStates();
        a.setLocalCarPose(tgt.x + 100, tgt.y + 100, 1, 0, 0, 0);
        a.setCameraTarget(tgt.x, tgt.y);
        for (let f = 0; f < 200; f++) a.renderOnce();
        const composite_onBridge = a.samplePixelComposite(tgt.x, tgt.y);
        const alpha_onBridge = a.getLayerAlphas()[1];

        // Scenario B — "under bridge": park car AT the target (under bridge),
        // offset sprite, layer 0.
        a.resetLayerStates();
        a.setLocalCarPose(tgt.x + 100, tgt.y + 100, 0, 0, 0, 0);
        a.setCameraTarget(tgt.x, tgt.y);
        for (let f = 0; f < 200; f++) a.renderOnce();
        const composite_under = a.samplePixelComposite(tgt.x, tgt.y);
        const alpha_under = a.getLayerAlphas()[1];

        return {
            tgt: { x: Math.round(tgt.x), y: Math.round(tgt.y), i: target },
            onBridge: { pixel: composite_onBridge, alpha1: alpha_onBridge },
            under: { pixel: composite_under, alpha1: alpha_under },
        };
    }, { trackId: TRACK_ID });

    if (out.error) return { pass: false, message: out.error };

    const isRed = p => p && p.r > 100 && p.g < 80 && p.b < 80;
    const isGrey = p => p && Math.abs(p.r - 60) < 25 && Math.abs(p.g - 60) < 25 && Math.abs(p.b - 60) < 25;

    const onBridgeRed = isRed(out.onBridge.pixel);
    const underRed = isRed(out.under.pixel);
    const onBridgeGreyish = isGrey(out.onBridge.pixel);

    const summary = `tgt=${JSON.stringify(out.tgt)} onBridge: pixel=${JSON.stringify(out.onBridge.pixel)} alpha1=${out.onBridge.alpha1?.toFixed(2)}; under: pixel=${JSON.stringify(out.under.pixel)} alpha1=${out.under.alpha1?.toFixed(2)}`;

    if (onBridgeRed) {
        return { pass: false, message: `BUG: trail visible THROUGH opaque bridge (should be hidden). ${summary}` };
    }
    if (!underRed) {
        return { pass: false, message: `BUG: trail invisible under faded bridge (should be visible). ${summary}` };
    }
    if (!onBridgeGreyish) {
        return { pass: false, message: `unexpected onBridge pixel (not grey nor red). ${summary}` };
    }
    return { pass: true, message: `2.5D semantics correct: trail hidden by opaque bridge, visible through faded bridge. ${summary}` };
}
