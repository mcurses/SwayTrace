/**
 * Probe E48 (observational) — car shadow across road→ramp→road.
 *
 * Poses the local car at 5 stations along ramp-eval's 0↔2 ramp under a
 * raking afternoon sun and screenshots each for review. The DETERMINISTIC
 * gate for the fix is the unit test (src/render/__tests__/rampCarShadow.
 * test.ts) — this probe produces the visual evidence the unit test can't
 * (that the rendered shadow is short + attached, no detached streak).
 * Always passes; review the screenshots under agent-docs/visual-probes/
 * ramp-shadow/.
 */
import { mkdir } from 'node:fs/promises';
import path from 'node:path';

const TRACK_ID = 'custom_rampeval';

export async function run({ page, outDir }) {
    const subDir = path.join(outDir, 'ramp-shadow');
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
        a.setTimeOfDay(0.72); // raking afternoon sun → long shadows if any
        return { ramps: ramps.map((r) => ({ from: r.fromLayer, to: r.toLayer, polygon: r.polygon })) };
    }, TRACK_ID);

    if (!setup.ramps?.length) return { pass: false, message: 'no ramps' };

    const ramp = setup.ramps[0];
    const poly = ramp.polygon;
    const aX = (poly[0][0] + poly[3][0]) / 2, aY = (poly[0][1] + poly[3][1]) / 2;
    const bX = (poly[1][0] + poly[2][0]) / 2, bY = (poly[1][1] + poly[2][1]) / 2;
    let tx = bX - aX, ty = bY - aY;
    const tLen = Math.hypot(tx, ty) || 1; tx /= tLen; ty /= tLen;
    const lo = Math.min(ramp.from, ramp.to), hi = Math.max(ramp.from, ramp.to);
    const back = tLen + 120;

    // flat-low (approach) → entry → mid → exit → flat-high.
    const stations = [
        { name: '1-flat-low',  x: aX - tx * back, y: aY - ty * back, layer: lo, t: 0 },
        { name: '2-entry',     x: aX + tx * 8,    y: aY + ty * 8,    layer: hi, t: 0.05 },
        { name: '3-mid',       x: (aX + bX) / 2,  y: (aY + bY) / 2,  layer: hi, t: 0.5 },
        { name: '4-exit',      x: bX - tx * 8,    y: bY - ty * 8,    layer: hi, t: 0.95 },
        { name: '5-flat-high', x: bX + tx * back, y: bY + ty * back, layer: hi, t: 1 },
    ];

    for (const st of stations) {
        const renderLayer = lo + st.t * (hi - lo);
        await page.evaluate(({ st, renderLayer }) => {
            const a = window.__SWAYTRACE_AGENT__;
            const lp = a.game.playerManager.getLocalPlayer();
            for (let i = 0; i < 18; i++) {
                a.setLocalCarPose(st.x, st.y, st.layer, 0, 0, 0);
                if (lp?.car) { lp.car.prevPos.x = st.x; lp.car.prevPos.y = st.y; lp.car.prevAngle = 0; lp.car.renderLayer = renderLayer; }
                a.setCameraTarget(st.x, st.y);
                a.renderOnce();
            }
        }, { st, renderLayer });
        await page.screenshot({ path: path.join(subDir, `${st.name}.png`), scale: 'css', type: 'png' });
    }

    return { pass: true, message: `wrote ${stations.length} road→ramp→road shadow screenshots (review under ramp-shadow/); gate = rampCarShadow unit test` };
}
