/**
 * Probe E47 (repro/verify) — car z-order across a ramp transition.
 *
 * ramp-eval has a 0↔2 ramp. Mid-ramp the integer car.layer = the
 * DESTINATION (high when going up, low when going down), but the car is
 * visually halfway (renderLayer ≈ mid). E46 splits the composite at
 * car.layer, so:
 *   - up   (car.layer = high): ramp (drawn at high) ≤ split → under car
 *   - down (car.layer = low):  ramp (drawn at high) > split → OVER car → car clips under
 *
 * This probe parks the car mid-ramp in both states and screenshots +
 * samples the composite at the car so we can SEE the asymmetry, and
 * re-verify after the fix (split should follow the ramp's HIGH layer so
 * the car sits ON the ramp in both directions).
 */
import { writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';

const TRACK_ID = 'custom_rampeval';

export async function run({ page, outDir }) {
    const subDir = path.join(outDir, 'ramp-zorder');
    await mkdir(subDir, { recursive: true });

    const setup = await page.evaluate(async (trackId) => {
        const a = window.__SWAYTRACE_AGENT__;
        const g = a.game;
        await new Promise((r) => {
            const t = setInterval(() => { if (g.net?.socketId) { clearInterval(t); r(); } }, 50);
            setTimeout(r, 8000);
        });
        g.loadTrack(trackId);
        a.enterPlayMode();
        g.playerManager.ensureLocalPlayer(g.net.socketId, 'P', g.session?.carType || null, { x: 0, y: 0, angle: 0 });
        a.suspendRemoteInterp(true);
        const ramps = a.getRampDiagnostics();
        a.setPaused(true);
        a.setTimeOfDay(0.5);
        return { ramps: ramps.map((r) => ({ id: r.id, from: r.fromLayer, to: r.toLayer, polygon: r.polygon })) };
    }, TRACK_ID);

    if (!setup.ramps || setup.ramps.length === 0) return { pass: false, message: 'no ramps' };

    const results = [];
    // Use the first ramp; its seam midpoint is where renderLayer ≈ mid.
    const ramp = setup.ramps[0];
    const poly = ramp.polygon;
    const cx = (poly[0][0] + poly[1][0] + poly[2][0] + poly[3][0]) / 4;
    const cy = (poly[0][1] + poly[1][1] + poly[2][1] + poly[3][1]) / 4;
    const lo = Math.min(ramp.from, ramp.to);
    const hi = Math.max(ramp.from, ramp.to);
    const mid = (lo + hi) / 2;

    for (const dir of ['up', 'down']) {
        // up: car came from lo, car.layer flipped to hi. down: came from hi → lo.
        const carLayer = dir === 'up' ? hi : lo;
        const sample = await page.evaluate(({ cx, cy, carLayer, renderLayer, hi }) => {
            const a = window.__SWAYTRACE_AGENT__;
            const g = a.game;
            const lp = g.playerManager.getLocalPlayer();
            let pix = null;
            for (let i = 0; i < 30; i++) {
                a.setLocalCarPose(cx, cy, carLayer, 0, 0, 0);
                if (lp?.car) {
                    lp.car.prevPos.x = cx; lp.car.prevPos.y = cy; lp.car.prevAngle = 0;
                    lp.car.renderLayer = renderLayer; // pin mid-ramp visual layer
                }
                a.setCameraTarget(cx, cy);
                a.renderOnce();
                if (i >= 6) pix = a.samplePixelCompositeForLayer(0, cx, cy);
            }
            return { carLayer: lp?.car?.layer, renderLayer: lp?.car?.renderLayer, pix };
        }, { cx, cy, carLayer, renderLayer: mid, hi });

        await page.screenshot({ path: path.join(subDir, `ramp-${dir}.png`), scale: 'css', type: 'png' });
        results.push({ dir, carLayer, ...sample });
    }

    const msg = results.map((r) => `${r.dir}: car.layer=${r.carLayer} renderLayer=${r.renderLayer} pix=${JSON.stringify(r.pix)}`).join(' | ');
    return { pass: true, message: `ramp ${ramp.from}->${ramp.to} mid (lo${lo}/hi${hi}); ${msg}` };
}
