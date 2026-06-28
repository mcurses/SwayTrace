/**
 * Probe E50 — the car casts a VISIBLE, ATTACHED contact shadow on its own
 * layer.
 *
 * Park the car on a flat layer-0 road point under a LOW sun (long shadow that
 * clears the car body). Sample the composite a fixed distance from the car in
 * the sun-shadow direction (should be in shadow → darker) and the same
 * distance in the OPPOSITE direction (lit road). Assert the shadow side is
 * meaningfully darker than the lit side, and the lit side is genuinely road
 * (not background) so the check isn't vacuous.
 *
 * Pre-E50 the car's own-layer shadow was height 1.5 (~3u offset ≈ invisible),
 * so shadow-side ≈ lit-side and this probe fails — confirmed by stashing the
 * ShadowRenderer change and re-running.
 */
import { writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';

const TRACK_ID = 'custom_rampeval';

export async function run({ page, outDir }) {
    const r = await page.evaluate(async (trackId) => {
        const a = window.__SWAYTRACE_AGENT__; const g = a.game;
        g.loadTrack(trackId);
        a.enterPlayMode();
        await new Promise((res) => { const t = setInterval(() => { if (g.net?.socketId) { clearInterval(t); res(); } }, 50); setTimeout(res, 8000); });
        g.playerManager.ensureLocalPlayer(g.net.socketId, 'P', g.session?.carType || null, { x: 0, y: 0, angle: 0 });
        a.suspendRemoteInterp?.(true);
        a.setPaused?.(true);

        // Pick a low-sun time with a real shadow (elevation low → long shadow).
        let light = null;
        for (const t of [0.26, 0.24, 0.28, 0.22, 0.3, 0.74, 0.76]) {
            a.setTimeOfDay(t);
            const l = a.getLightState();
            if (l && l.shadowStrength > 0.2 && l.elevation < 0.4) { light = { ...l, t }; break; }
        }
        if (!light) { a.setTimeOfDay(0.26); light = { ...a.getLightState(), t: 0.26 }; }
        const ang = light.angle * Math.PI / 180;
        const elev = Math.max(0.1, Math.min(1, light.elevation));
        let sxu = Math.sin(ang) / elev, syu = -Math.cos(ang) / elev;
        const mag = Math.hypot(sxu, syu) || 1;
        sxu /= mag; syu /= mag; // unit shadow direction

        // Sample at several distances along the sun-shadow ray — the shadow's
        // length varies with elevation, so scan rather than hardcode one offset.
        const DISTS = [25, 40, 55, 75, 100, 130];
        const onRoad0 = (wx, wy) =>
            g.track.distanceToLayerChunks(wx, wy, 0) <= 0
            && (g.layerTransitions?.rampHiForPoint?.(wx, wy) == null);

        // Flat layer-0 spot with road on both sides out to a useful distance.
        const ms = a.game.mapSize;
        let spot = null;
        for (let gx = 0.12; gx < 0.95 && !spot; gx += 0.05) {
            for (let gy = 0.12; gy < 0.95 && !spot; gy += 0.05) {
                const wx = ms.width * gx, wy = ms.height * gy;
                if (!onRoad0(wx, wy)) continue;
                if (!onRoad0(wx + sxu * 55, wy + syu * 55)) continue;
                if (!onRoad0(wx - sxu * 55, wy - syu * 55)) continue;
                spot = { wx, wy };
            }
        }
        if (!spot) return { error: 'no flat layer-0 spot with clear shadow/lit samples found' };

        const lp = g.playerManager.getLocalPlayer();
        for (let i = 0; i < 12; i++) {
            a.setLocalCarPose(spot.wx, spot.wy, 0, 0, 0, 0);
            if (lp?.car) { lp.car.prevPos.x = spot.wx; lp.car.prevPos.y = spot.wy; lp.car.renderLayer = 0; }
            a.setCameraTarget(spot.wx, spot.wy);
            a.renderOnce();
        }

        const lumAt = (wx, wy) => {
            const s = a.worldToScreenForLayer(0, wx, wy);
            const p = a.samplePixelScreen(s.sx, s.sy);
            return { lum: p.r + p.g + p.b, a: p.a };
        };
        const samples = [];
        for (const d of DISTS) {
            const sh = lumAt(spot.wx + sxu * d, spot.wy + syu * d);
            const li = lumAt(spot.wx - sxu * d, spot.wy - syu * d);
            const bothRoad = sh.a >= 200 && li.a >= 200;
            samples.push({ d, shadow: sh.lum, lit: li.lum, drop: li.lum - sh.lum, bothRoad });
        }
        const carCenter = lumAt(spot.wx, spot.wy);
        const shot = a.dumpComposite ? a.dumpComposite() : null;
        return { light, spot, samples, carCenter, sxu, syu, shot };
    }, TRACK_ID);

    if (r.error) return { pass: false, message: r.error };

    // Dump the frame so the shadow can be eyeballed / the sampling debugged.
    if (r.shot) {
        const subdir = path.join(outDir, 'car-contact-shadow');
        await mkdir(subdir, { recursive: true });
        await writeFile(path.join(subdir, 'frame.png'), Buffer.from(String(r.shot).replace(/^data:image\/png;base64,/, ''), 'base64'));
    }

    const valid = r.samples.filter((s) => s.bothRoad);
    const fails = [];
    if (valid.length < 2) fails.push(`probe spot invalid: only ${valid.length} on-road sample distances`);
    const best = valid.reduce((m, s) => (s.drop > m.drop ? s : m), { drop: -Infinity, d: 0 });
    if (best.drop < 18) {
        fails.push(`car contact shadow not visible: max drop=${best.drop} across distances ${JSON.stringify(valid.map((s) => ({ d: s.d, drop: s.drop })))} (need ≥18)`);
    }

    const pass = fails.length === 0;
    return {
        pass,
        message: pass
            ? `attached car shadow visible: shadow darker by ${best.drop} lum at ${best.d}u toward the sun (t=${r.light.t.toFixed(2)} elev=${r.light.elevation.toFixed(2)})`
            : fails.join(' | '),
    };
}
