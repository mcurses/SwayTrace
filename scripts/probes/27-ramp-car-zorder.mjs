/**
 * Probe E47 — car stays ON the ramp surface (no clip) across the whole
 * transition, in both directions.
 *
 * ramp-eval has a 0↔2 ramp. The car drives ON the ramp surface (drawn at
 * the HIGH layer). Before E47 the E46 split used car.layer, which flips
 * to the DESTINATION at entry — so descending (car.layer = low) the ramp
 * surface painted OVER the car and it vanished. E47 splits at the ramp's
 * HIGH layer while on a ramp, so the car sits on the ramp both ways.
 *
 * This probe parks the car at the ramp centre and sweeps renderLayer from
 * just above the low layer to just below the high layer, simulating both
 * an up-drive (car.layer = high) and a down-drive (car.layer = low). At
 * every step the composite pixel at the car must be the CAR (not the
 * road-grey ramp surface), proving no clip anywhere along the ramp.
 */
import { writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';

const TRACK_ID = 'custom_rampeval';

/** Road-grey ≈ {60,60,60}: r≈g≈b and dark. The car sprite is not grey. */
function isRoadGrey(p) {
    if (!p || p.a === 0) return true; // nothing drawn = car clipped/empty
    const { r, g, b } = p;
    const spread = Math.max(r, g, b) - Math.min(r, g, b);
    return spread < 18 && r < 110;
}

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
        return { ramps: ramps.map((r) => ({ from: r.fromLayer, to: r.toLayer, polygon: r.polygon })) };
    }, TRACK_ID);

    if (!setup.ramps?.length) return { pass: false, message: 'no ramps' };

    const ramp = setup.ramps[0];
    const poly = ramp.polygon;
    const cx = (poly[0][0] + poly[1][0] + poly[2][0] + poly[3][0]) / 4;
    const cy = (poly[0][1] + poly[1][1] + poly[2][1] + poly[3][1]) / 4;
    const lo = Math.min(ramp.from, ramp.to);
    const hi = Math.max(ramp.from, ramp.to);
    const fracs = [0.2, 0.5, 0.8];

    const clips = [];
    for (const dir of ['up', 'down']) {
        const carLayer = dir === 'up' ? hi : lo; // car.layer = destination
        for (const f of fracs) {
            const renderLayer = lo + f * (hi - lo);
            const pix = await page.evaluate(({ cx, cy, carLayer, renderLayer }) => {
                const a = window.__SWAYTRACE_AGENT__;
                const lp = a.game.playerManager.getLocalPlayer();
                let p = null;
                for (let i = 0; i < 20; i++) {
                    a.setLocalCarPose(cx, cy, carLayer, 0, 0, 0);
                    if (lp?.car) {
                        lp.car.prevPos.x = cx; lp.car.prevPos.y = cy; lp.car.prevAngle = 0;
                        lp.car.renderLayer = renderLayer;
                    }
                    a.setCameraTarget(cx, cy);
                    a.renderOnce();
                    if (i >= 6) p = a.samplePixelCompositeForLayer(0, cx, cy);
                }
                return p;
            }, { cx, cy, carLayer, renderLayer });
            if (isRoadGrey(pix)) clips.push({ dir, renderLayer: +renderLayer.toFixed(2), pix });
        }
    }

    // Screenshots of the mid-ramp extremes for review.
    for (const dir of ['up', 'down']) {
        const carLayer = dir === 'up' ? hi : lo;
        await page.evaluate(({ cx, cy, carLayer, renderLayer }) => {
            const a = window.__SWAYTRACE_AGENT__;
            const lp = a.game.playerManager.getLocalPlayer();
            for (let i = 0; i < 12; i++) {
                a.setLocalCarPose(cx, cy, carLayer, 0, 0, 0);
                if (lp?.car) { lp.car.prevPos.x = cx; lp.car.prevPos.y = cy; lp.car.renderLayer = renderLayer; }
                a.setCameraTarget(cx, cy);
                a.renderOnce();
            }
        }, { cx, cy, carLayer, renderLayer: (lo + hi) / 2 });
        await page.screenshot({ path: path.join(subDir, `ramp-${dir}.png`), scale: 'css', type: 'png' });
    }

    const pass = clips.length === 0;
    return {
        pass,
        message: pass
            ? `ramp ${lo}->${hi}: car visible (on the ramp surface) at all ${fracs.length} renderLayers, both directions`
            : `car CLIPPED under the ramp at: ${clips.map((c) => `${c.dir}@rl${c.renderLayer}=${JSON.stringify(c.pix)}`).join(', ')}`,
    };
}
