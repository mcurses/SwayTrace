/**
 * Probe E48 — car shadow on a ramp stays short + attached (no giant
 * detached streak), road→ramp→road.
 *
 * Before E48 the per-ramp car-shadow pass used height
 * `(carLayer - recvLayer(tFor(carPos))) * HEIGHT_PER_LAYER + ...`, and
 * `tFor`/`recvLayer` extrapolate linearly outside the ramp polygon — so
 * a car near the ramp (t≈-1.2) projected a ~125-unit detached streak
 * across the ramp surface, and mid-ramp the renderLayer-vs-tFor mismatch
 * left the shadow detached. E48: the on-ramp car rides ON the surface, so
 * its shadow is a short contact shadow (CAR_HEIGHT + jump); off-ramp cars
 * are skipped (the flat receiver pass owns them).
 *
 * The probe poses the car at ramp stations and walks OUTWARD along the
 * shadow (light) direction, finding the farthest pixel still darkened by
 * the car's shadow. Asserts that extent is small (≤ ~55 world units) at
 * every on-ramp station — i.e. no long/detached streak.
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
        const light = a.getLightState?.() ?? null;
        return { light, ramps: ramps.map((r) => ({ from: r.fromLayer, to: r.toLayer, polygon: r.polygon })) };
    }, TRACK_ID);

    if (!setup.ramps?.length) return { pass: false, message: 'no ramps' };
    if (!setup.light) return { pass: false, message: 'no light state' };

    // Shadow direction in world space (matches the renderer's day-shadow
    // projection (sx, sy) = (sin a / elev, -cos a / elev), normalized).
    const aRad = (setup.light.angle * Math.PI) / 180;
    let sdx = Math.sin(aRad), sdy = -Math.cos(aRad);
    const sl = Math.hypot(sdx, sdy) || 1;
    sdx /= sl; sdy /= sl;

    const ramp = setup.ramps[0];
    const poly = ramp.polygon;
    const aX = (poly[0][0] + poly[3][0]) / 2, aY = (poly[0][1] + poly[3][1]) / 2;
    const bX = (poly[1][0] + poly[2][0]) / 2, bY = (poly[1][1] + poly[2][1]) / 2;
    let tx = bX - aX, ty = bY - aY;
    const tLen = Math.hypot(tx, ty) || 1; tx /= tLen; ty /= tLen;
    const lo = Math.min(ramp.from, ramp.to), hi = Math.max(ramp.from, ramp.to);

    const stations = [
        { name: '2-entry', t: 0.05 },
        { name: '3-mid',   t: 0.5 },
        { name: '4-exit',  t: 0.95 },
    ];
    const EDITOR_TO_WORLD = 6;
    const MAX_EXTENT = 55; // world units; contact shadow ≈ CAR_HEIGHT(1.5)*few

    const results = [];
    for (const st of stations) {
        const wx = (aX + (bX - aX) * st.t);
        const wy = (aY + (bY - aY) * st.t);
        const renderLayer = lo + st.t * (hi - lo);
        const extent = await page.evaluate(({ wx, wy, renderLayer, hi, sdx, sdy }) => {
            const a = window.__SWAYTRACE_AGENT__;
            const lp = a.game.playerManager.getLocalPlayer();
            const sampleLayer = Math.round(renderLayer);
            const settle = () => {
                for (let i = 0; i < 16; i++) {
                    a.setLocalCarPose(wx, wy, hi, 0, 0, 0);
                    if (lp?.car) { lp.car.prevPos.x = wx; lp.car.prevPos.y = wy; lp.car.prevAngle = 0; lp.car.renderLayer = renderLayer; }
                    a.setCameraTarget(wx, wy);
                    a.renderOnce();
                }
            };
            settle();
            // Baseline ramp color: sample perpendicular to the shadow, far
            // from the car (unshadowed surface).
            const perpX = -sdy, perpY = sdx;
            const base = a.samplePixelCompositeForLayer(sampleLayer, wx + perpX * 110, wy + perpY * 110);
            const baseSum = base.r + base.g + base.b;
            // Walk outward along the shadow direction; record the farthest
            // radius whose pixel is clearly darker than the ramp (shadow).
            let maxDark = 0;
            for (let r = 18; r <= 160; r += 6) {
                const p = a.samplePixelCompositeForLayer(sampleLayer, wx + sdx * r, wy + sdy * r);
                const sum = p.r + p.g + p.b;
                if (p.a > 0 && sum < baseSum - 40) maxDark = r;
            }
            return { maxDark, baseSum };
        }, { wx, wy, renderLayer, hi, sdx, sdy });
        results.push({ st: st.name, rl: +renderLayer.toFixed(2), maxDark: extent.maxDark });
    }

    const offenders = results.filter((r) => r.maxDark > MAX_EXTENT);
    const pass = offenders.length === 0;
    return {
        pass,
        message: pass
            ? `car ramp shadow stays attached (max extent ≤ ${MAX_EXTENT}wu): ${results.map((r) => `${r.st}=${r.maxDark}`).join(' ')}`
            : `car ramp shadow too long/detached at: ${offenders.map((r) => `${r.st}(rl${r.rl})=${r.maxDark}wu`).join(', ')} [all: ${results.map((r) => `${r.st}=${r.maxDark}`).join(' ')}]`,
    };
}
