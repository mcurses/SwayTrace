/**
 * Probe: E12 regression. When the player is approaching a ramp from below
 * (on a lower layer, geometrically about to enter the higher-layer chunk),
 * the higher chunk's alpha must STAY at 1.0 — the lookAheadLayer gate
 * should suppress the under-bridge fade because the player is heading
 * onto the bridge, not under it.
 *
 * Fixture: AutoFig8 (layers 0/1/2). At sample 176, the car is on layer 0
 * with d-to-layer-1 = -49 (just inside L1 polygon), heading toward
 * higher-layer samples.
 */

const TRACK_ID = 'custom_qceju9r0v'; // AutoFig8

export async function run({ page, outDir }) {
    const out = await page.evaluate((trackId) => {
        const a = window.__SWAYTRACE_AGENT__;
        const g = a.game;
        // Switch to the layered fixture
        g.loadTrack(trackId);
        a.enterPlayMode();
        // Make sure we have a local player
        const lp = g.playerManager.ensureLocalPlayer(g.net.socketId, 'Probe', g.session?.carType || null, { x: 0, y: 0, angle: 0 });

        // Suspend remote interp + freeze loop so we drive deterministically.
        a.suspendRemoteInterp(true);
        a.setPaused(true);

        const samples = g.track['centerlineSamples'];
        const annotations = g.track['centerlineAnnotations'];

        // Find first layer-1 sample index for the bridge.
        const firstL1 = annotations.findIndex(x => x.layer === 1);
        if (firstL1 < 0) return { error: 'no layer 1 samples' };

        // Probe a window of indices around the layer-0 → layer-1 transition.
        const probeSamples = [firstL1 - 3, firstL1 - 1, firstL1, firstL1 + 1, firstL1 + 3].filter(i => i >= 0 && i < samples.length);

        const observations = [];
        for (const i of probeSamples) {
            const s = samples[i];
            const nxt = samples[(i + 1) % samples.length];
            const vx = nxt.x - s.x, vy = nxt.y - s.y;
            // Position the car ON layer 0 here (worst case: even though geometrically inside the
            // higher polygon, the lookahead gate should keep the bridge opaque since the player is
            // heading INTO higher-layer samples).
            a.setLocalCarPose(s.x, s.y, 0, Math.atan2(vy, vx), vx, vy);
            a.setCameraTarget(s.x, s.y);
            // Render multiple frames so temporal smoothing settles.
            for (let f = 0; f < 60; f++) a.renderOnce();
            const alphas = a.getLayerAlphas();
            const dToL1 = a.probeDistanceToLayer(s.x, s.y, 1);
            const ahead = a.probeLookAhead(s.x, s.y, vx, vy, 10);
            observations.push({
                i,
                x: Math.round(s.x), y: Math.round(s.y),
                sampleLayer: annotations[i].layer,
                bridgeOver: annotations[i].bridgeOver,
                dToL1: Math.round(dToL1),
                ahead,
                alpha1: alphas[1] ?? null,
            });
        }

        // Capture composite for visual inspection at the worst-case sample.
        const worst = observations[Math.floor(observations.length / 2)];
        const s = samples[worst.i];
        a.setLocalCarPose(s.x, s.y, 0, 0, 1, 0);
        a.setCameraTarget(s.x, s.y);
        for (let f = 0; f < 60; f++) a.renderOnce();
        const compositePng = a.dumpComposite();
        return { observations, worst, compositePng };
    }, TRACK_ID);

    if (out.error) return { pass: false, message: out.error };

    // Save screenshot
    const fs = await import('node:fs/promises');
    const path = await import('node:path');
    const png = out.compositePng.replace(/^data:image\/png;base64,/, '');
    await fs.writeFile(path.join(outDir, '01-bridge-fade-on-ramp-approach.png'), Buffer.from(png, 'base64'));

    // Assertion: alpha for layer 1 should be at or near 1.0 across all approach observations.
    // (Was 0.35 prior to the lookahead-gate-inside-polygon fix.)
    const TOLERANCE = 0.05;
    const failures = out.observations.filter(o => o.alpha1 !== null && o.alpha1 < 1.0 - TOLERANCE);
    if (failures.length > 0) {
        return {
            pass: false,
            message: `bridge alpha dropped during ramp approach: ${failures.map(f => `i=${f.i} alpha=${f.alpha1?.toFixed(2)} (d=${f.dToL1}, ahead=${f.ahead})`).join('; ')}`,
            observations: out.observations,
        };
    }

    return {
        pass: true,
        message: `alpha stayed ≥${(1.0 - TOLERANCE).toFixed(2)} across ${out.observations.length} samples`,
        observations: out.observations,
    };
}
