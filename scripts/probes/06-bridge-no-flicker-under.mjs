/**
 * Probe: E13.6 regression. When the player is under a bridge — stationary,
 * or driving in circles — the bridge MUST stay faded. Previously the fade
 * gate used velocity-based lookAheadLayer; if the nearest centerline
 * sample was on the bridge (layer 1), lookahead returned 1 → "heading
 * onto bridge" → bridge stayed opaque. Stopping or turning changed
 * velocity direction → flipped opaque/transparent flicker.
 *
 * Method: position the car deep inside the bridge polygon on layer 0,
 * vary velocity through 12 directions (full rotation), assert the
 * bridge's TARGET alpha stays at MIN_ALPHA every direction.
 */

const TRACK_ID = 'custom_rgl3retss'; // NT1337 — single bridge over single road loop, real crossing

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

        // Find the BEST layer-0 sample for the under-bridge test: must be
        // DEEPLY inside both layer-0 AND layer-1 polygons (so lowerHasRoadHere
        // is unambiguous and we're well inside the bridge span), AND the
        // nearest layer-1 sample must have bridgeOver=true.
        let target = -1, bestScore = -Infinity;
        for (let i = 0; i < samples.length; i++) {
            if (annotations[i].layer !== 0) continue;
            const s = samples[i];
            const dToL1 = a.probeDistanceToLayer(s.x, s.y, 1);
            const dToL0 = a.probeDistanceToLayer(s.x, s.y, 0);
            if (dToL1 > -5) continue;     // need to be inside layer-1 with margin
            if (dToL0 > -5) continue;     // need to be inside layer-0 with margin
            let bestD = Infinity, bestIdx = -1;
            for (let j = 0; j < samples.length; j++) {
                if (annotations[j].layer !== 1) continue;
                const dx = samples[j].x - s.x, dy = samples[j].y - s.y;
                const dd = dx * dx + dy * dy;
                if (dd < bestD) { bestD = dd; bestIdx = j; }
            }
            if (bestIdx < 0) continue;
            if (!annotations[bestIdx].bridgeOver) continue;
            // Prefer the sample deepest inside both polygons.
            const score = Math.min(-dToL1, -dToL0);
            if (score > bestScore) { bestScore = score; target = i; }
        }
        if (target < 0) return { error: 'no deep under-bridge crossing sample found' };

        // Pre-flight: check if isUnderRealBridgeCrossing returns true at the target XY.
        const isReal = a.probeIsUnderRealBridgeCrossing(samples[target].x, samples[target].y, 0, 1);
        const dToL0_at = a.probeDistanceToLayer(samples[target].x, samples[target].y, 0);
        const dToL1_at = a.probeDistanceToLayer(samples[target].x, samples[target].y, 1);

        const tgt = samples[target];

        // Sweep through 12 velocity directions + zero, render multiple frames
        // each to let smoothing settle, capture the bridge (layer 1) alpha.
        const results = [];
        const directions = [
            { vx: 0, vy: 0, name: 'stopped' },
        ];
        for (let k = 0; k < 12; k++) {
            const angle = (k / 12) * 2 * Math.PI;
            directions.push({
                vx: 30 * Math.cos(angle),
                vy: 30 * Math.sin(angle),
                name: `dir_${Math.round(angle * 180 / Math.PI)}deg`,
            });
        }
        for (const dir of directions) {
            a.setLocalCarPose(tgt.x, tgt.y, 0, Math.atan2(dir.vy, dir.vx), dir.vx, dir.vy);
            a.setCameraTarget(tgt.x, tgt.y);
            for (let f = 0; f < 200; f++) a.renderOnce();
            const alphas = a.getLayerAlphas();
            const lp = g.playerManager.getLocalPlayer();
            // Debug: re-probe at the ACTUAL car position the runtime sees
            const probeRealAtCar = a.probeIsUnderRealBridgeCrossing(lp.car.position.x, lp.car.position.y, 0, 1);
            const dL1AtCar = a.probeDistanceToLayer(lp.car.position.x, lp.car.position.y, 1);
            const dL0AtCar = a.probeDistanceToLayer(lp.car.position.x, lp.car.position.y, 0);
            results.push({
                ...dir,
                alpha1: alphas[1] ?? null,
                carPos: { x: lp.car.position.x, y: lp.car.position.y, layer: lp.car.layer },
                probeRealAtCar, dL1AtCar, dL0AtCar,
            });
        }
        return {
            tgt: { x: Math.round(tgt.x), y: Math.round(tgt.y), i: target },
            isReal, dToL0_at, dToL1_at,
            results,
        };
    }, { trackId: TRACK_ID });

    if (out.error) return { pass: false, message: out.error };

    // Pass: every direction's settled bridge alpha must be MIN_ALPHA (0.35)
    // ± tolerance. If any direction shows opaque (alpha > 0.5), the gate
    // is still velocity-sensitive and the flicker bug is present.
    const TOLERANCE = 0.15; // allow some smoothing wiggle
    const failures = out.results.filter(r => r.alpha1 === null || r.alpha1 > 0.35 + TOLERANCE);
    const summary = out.results.map(r => `${r.name}=${r.alpha1?.toFixed(2)}`).join(', ');
    if (failures.length > 0) {
        return {
            pass: false,
            message: `bridge fade flickers at tgt=${JSON.stringify(out.tgt)}. isUnderRealBridgeCrossing=${out.isReal}, dToL0=${out.dToL0_at?.toFixed(1)}, dToL1=${out.dToL1_at?.toFixed(1)}. ${failures.map(f => `${f.name}=${f.alpha1?.toFixed(2)}`).join('; ')}. Full: ${summary}`,
        };
    }
    return { pass: true, message: `bridge alpha stable at MIN across all 13 velocity directions. ${summary}` };
}
