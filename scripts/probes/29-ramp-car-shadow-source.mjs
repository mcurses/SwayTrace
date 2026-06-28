/**
 * Probe E48.2 — the on-ramp car casts NO receiver-pass shadow onto the
 * flat layers below it (which would land a detached blob on visible
 * lower-layer road, growing 95→360px as the car climbs). The per-ramp
 * pass owns the on-ramp car's (short, contact) shadow.
 *
 * Uses `worldRenderer.lastShadowStats` (per-layer `hasDynamicCaster`)
 * rather than pixels — deterministic across parallax.
 *
 *   on-ramp car   → NO layer reports a dynamic car caster (suppressed).
 *   off-ramp car  → a lower layer DOES (control: proves not vacuous).
 */
const TRACK_ID = 'custom_rampeval';

export async function run({ page }) {
    const setup = await page.evaluate(async (trackId) => {
        const a = window.__SWAYTRACE_AGENT__;
        const g = a.game;
        await new Promise((r) => { const t = setInterval(() => { if (g.net?.socketId) { clearInterval(t); r(); } }, 50); setTimeout(r, 8000); });
        g.loadTrack(trackId);
        a.enterPlayMode();
        g.playerManager.ensureLocalPlayer(g.net.socketId, 'P', g.session?.carType || null, { x: 0, y: 0, angle: 0 });
        a.suspendRemoteInterp(true);
        const ramps = a.getRampDiagnostics();
        a.setPaused(true);
        a.setTimeOfDay(0.72);
        return { ramps: ramps.map((r) => ({ from: r.fromLayer, to: r.toLayer, polygon: r.polygon })) };
    }, TRACK_ID);
    if (!setup.ramps?.length) return { pass: false, message: 'no ramps' };

    const ramp = setup.ramps[0];
    const poly = ramp.polygon;
    const cx = (poly[0][0] + poly[1][0] + poly[2][0] + poly[3][0]) / 4;
    const cy = (poly[0][1] + poly[1][1] + poly[2][1] + poly[3][1]) / 4;
    const lo = Math.min(ramp.from, ramp.to), hi = Math.max(ramp.from, ramp.to);

    const probeAt = (wx, wy, layer, renderLayer) => page.evaluate(({ wx, wy, layer, renderLayer }) => {
        const a = window.__SWAYTRACE_AGENT__;
        const lp = a.game.playerManager.getLocalPlayer();
        for (let i = 0; i < 8; i++) {
            a.setLocalCarPose(wx, wy, layer, 0, 0, 0);
            if (lp?.car) { lp.car.prevPos.x = wx; lp.car.prevPos.y = wy; lp.car.renderLayer = renderLayer; }
            a.setCameraTarget(wx, wy);
            a.renderOnce();
        }
        const stats = a.game.worldRenderer?.lastShadowStats ?? [];
        return stats.filter((s) => s.hasDynamicCaster).map((s) => s.L);
    }, { wx, wy, layer, renderLayer });

    // 1. Car ON the ramp, mid-climb: expect NO dynamic car caster anywhere.
    const onRamp = await probeAt(cx, cy, hi, (lo + hi) / 2);

    // 2. Control: car OFF any ramp, on the hi-layer road, well clear of
    //    the ramp polygons. E50 — the car casts a contact shadow ONLY on its
    //    OWN layer (hi); it no longer projects down onto lower layers. So the
    //    hi-layer pass MUST flag a dynamic caster (proves the telemetry path
    //    works) and layer 0 must NOT (proves the downward projection is gone).
    const ctrl = await page.evaluate(({ hi }) => {
        const a = window.__SWAYTRACE_AGENT__;
        const lt = a.game.layerTransitions;
        const lp = a.game.playerManager.getLocalPlayer();
        // Scan the map for a hi-layer road point with no ramp under it.
        const ms = a.game.mapSize;
        let found = null;
        for (let gx = 0.1; gx < 1 && !found; gx += 0.1) {
            for (let gy = 0.1; gy < 1 && !found; gy += 0.1) {
                const wx = ms.width * gx, wy = ms.height * gy;
                if (lt?.rampHiForPoint?.(wx, wy) != null) continue;
                if (a.game.track.distanceToLayerChunks(wx, wy, hi) <= 0) found = { wx, wy };
            }
        }
        if (!found) return { layers: [], found: null };
        for (let i = 0; i < 8; i++) {
            a.setLocalCarPose(found.wx, found.wy, hi, 0, 0, 0);
            if (lp?.car) { lp.car.prevPos.x = found.wx; lp.car.prevPos.y = found.wy; lp.car.renderLayer = hi; }
            a.setCameraTarget(found.wx, found.wy);
            a.renderOnce();
        }
        const stats = a.game.worldRenderer?.lastShadowStats ?? [];
        return { layers: stats.filter((s) => s.hasDynamicCaster).map((s) => s.L), found };
    }, { hi });
    const offRamp = ctrl.layers;

    const fails = [];
    if (onRamp.length > 0) fails.push(`on-ramp car still casts a receiver shadow on layer(s) ${onRamp.join(',')} (detached-blob bug)`);
    // E50 — off-ramp car casts on its OWN layer (hi) only.
    if (!offRamp.includes(hi)) fails.push(`control vacuous: off-ramp car cast NO receiver shadow on its own layer ${hi} — probe not exercising the path (got [${offRamp.join(',')}])`);
    if (hi !== 0 && offRamp.includes(0)) fails.push(`off-ramp car cast a receiver shadow on lower layer 0 — E50 removed the car's downward projection (got [${offRamp.join(',')}])`);

    const pass = fails.length === 0;
    return {
        pass,
        message: pass
            ? `on-ramp car casts no receiver shadow (suppressed); off-ramp car casts on its own layer only [${offRamp.join(',')}] (hi=${hi}, no downward projection)`
            : fails.join(' | '),
    };
}
