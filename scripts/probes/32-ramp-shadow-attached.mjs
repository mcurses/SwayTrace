/**
 * Probe E50.1 — the car's contact shadow stays ATTACHED to the car on a ramp
 * (it must not snap to the upper-layer parallax and detach).
 *
 * Park the car mid-ramp with the camera on it (so the car sits at screen
 * centre) under a low sun. Sample the composite just past the car body in the
 * screen-space sun direction (where an ATTACHED shadow falls) vs the opposite
 * side. Attached → the sunward side near the car is darker. With the pre-fix
 * warpScreen base, the shadow base drifted up-ramp, so the near-car sunward
 * sample was NOT in shadow → this probe fails.
 */
import { writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';

// Steep 0→5 ramp: the bigger layer gap maximises the warpScreen-vs-renderLayer
// parallax divergence, which is what detached the shadow on tall ramps.
const TRACK_ID = 'custom_rampsteep';

export async function run({ page, outDir }) {
    const r = await page.evaluate(async (trackId) => {
        const a = window.__SWAYTRACE_AGENT__; const g = a.game;
        g.loadTrack(trackId);
        a.enterPlayMode();
        await new Promise((res) => { const t = setInterval(() => { if (g.net?.socketId) { clearInterval(t); res(); } }, 50); setTimeout(res, 8000); });
        g.playerManager.ensureLocalPlayer(g.net.socketId, 'P', g.session?.carType || null, { x: 0, y: 0, angle: 0 });
        a.suspendRemoteInterp?.(true);
        a.setPaused?.(true);

        const ramps = a.getRampDiagnostics();
        if (!ramps?.length) return { error: 'no ramps' };
        const ramp = ramps[0];
        const poly = ramp.polygon;
        // Position NEAR THE TOP of the ramp (t≈0.85), where the warpScreen
        // (linear) vs renderLayer (nonlinear parallax) divergence is largest —
        // the ramp centre (t=0.5) hides it. v0/v3 = from-side, v1/v2 = to-side.
        const T = 0.85;
        const fromMidX = (poly[0][0] + poly[3][0]) / 2, fromMidY = (poly[0][1] + poly[3][1]) / 2;
        const toMidX = (poly[1][0] + poly[2][0]) / 2, toMidY = (poly[1][1] + poly[2][1]) / 2;
        const cx = fromMidX + T * (toMidX - fromMidX);
        const cy = fromMidY + T * (toMidY - fromMidY);
        const lo = Math.min(ramp.fromLayer, ramp.toLayer);
        const hi = Math.max(ramp.fromLayer, ramp.toLayer);
        const midLayer = ramp.fromLayer + T * (ramp.toLayer - ramp.fromLayer);

        // Low sun for a shadow that clears the car body.
        let light = null;
        for (const t of [0.26, 0.24, 0.28, 0.74, 0.30]) {
            a.setTimeOfDay(t);
            const l = a.getLightState();
            if (l && l.shadowStrength > 0.2 && l.elevation < 0.4) { light = { ...l, t }; break; }
        }
        if (!light) { a.setTimeOfDay(0.26); light = { ...a.getLightState(), t: 0.26 }; }
        const ang = light.angle * Math.PI / 180;
        const elev = Math.max(0.1, Math.min(1, light.elevation));
        let sxu = Math.sin(ang) / elev, syu = -Math.cos(ang) / elev;
        const mag = Math.hypot(sxu, syu) || 1; sxu /= mag; syu /= mag;

        // Park the car mid-ramp.
        const lp = g.playerManager.getLocalPlayer();
        for (let i = 0; i < 16; i++) {
            a.setLocalCarPose(cx, cy, hi, ramp.angle ?? 0, 0, 0);
            if (lp?.car) { lp.car.prevPos.x = cx; lp.car.prevPos.y = cy; lp.car.renderLayer = midLayer; }
            a.setCameraTarget(cx, cy);
            a.renderOnce();
        }
        // The car's ACTUAL render layer after the frame (LayerTransitionController
        // may recompute it from position) — the same value the car render + the
        // E50.1 shadow use, so we can reproduce the car's screen transform.
        const rl = lp?.car?.renderLayer ?? midLayer;

        // Reproduce WorldRenderer's car transform (CAMERA_HEIGHT_CARS=20,
        // MAX_FACTOR_CARS=10) so we map any world point to its on-screen pixel
        // regardless of where the camera framed the car.
        const cs = g.canvasSize ?? { width: 0, height: 0 };
        const ws = g.worldScale ?? 1;
        const cam = g.camera.position;
        const dist = 20 - rl;
        const f = dist < 2 ? 10 : 20 / dist;
        const k = ws * f;
        const pivotX = cs.width / (2 * ws) - cam.x;
        const pivotY = cs.height / (2 * ws) - cam.y;
        const toScreen = (wx, wy) => [
            Math.floor(cs.width / 2 - pivotX * k) + wx * k,
            Math.floor(cs.height / 2 - pivotY * k) + wy * k,
        ];
        const carScreen = toScreen(cx, cy);
        // Direction-agnostic attachment scan: over a screen neighbourhood of the
        // car, classify pixels by luminance. Road ≈ 166; the contact shadow is
        // multiply-0.45 over road ≈ ~90; the car body ≈ ~36. So a SHADOW pixel
        // is lum in [60,148] on the road. "Attached" = such pixels exist AND the
        // nearest one is touching the car body (the bug detached them up-ramp,
        // leaving a gap of lit road between the car and its shadow).
        const R = 95, STEP = 5, CAR_BODY_R = 14;
        let shadowCount = 0, nearest = Infinity, farthest = 0, roadCount = 0;
        for (let dx = -R; dx <= R; dx += STEP) {
            for (let dy = -R; dy <= R; dy += STEP) {
                const px = carScreen[0] + dx, py = carScreen[1] + dy;
                const dist = Math.hypot(dx, dy);
                if (dist < CAR_BODY_R) continue; // skip the car body itself
                const p = a.samplePixelScreen(Math.round(px), Math.round(py));
                if (p.a < 200) continue; // off-road / background
                const lum = p.r + p.g + p.b;
                if (lum > 148) { roadCount++; continue; } // lit road
                if (lum < 60) continue; // residual car body / very dark
                shadowCount++;
                if (dist < nearest) nearest = dist;
                if (dist > farthest) farthest = dist;
            }
        }
        const shot = a.dumpComposite ? a.dumpComposite() : null;
        return { light, midLayer, rl, lo, hi, carScreen, shadowCount, roadCount,
                 nearest: nearest === Infinity ? -1 : nearest, farthest, shot };
    }, TRACK_ID);

    if (r.error) return { pass: false, message: r.error };
    if (r.shot) {
        const subdir = path.join(outDir, 'ramp-shadow');
        await mkdir(subdir, { recursive: true });
        await writeFile(path.join(subdir, 'mid-attached.png'), Buffer.from(String(r.shot).replace(/^data:image\/png;base64,/, ''), 'base64'));
    }

    const fails = [];
    if (r.roadCount < 20) fails.push(`invalid spot: too little road around the car (roadCount=${r.roadCount}) — can't judge attachment`);
    if (r.shadowCount < 6) fails.push(`no contact shadow found near the car (shadowCount=${r.shadowCount}) — shadow missing`);
    // Attached = the nearest shadow pixel touches the car body (≤ ~26px from
    // centre, i.e. just outside the ~14px body radius). A detached shadow sits
    // in a gap further out.
    else if (r.nearest > 26) fails.push(`ramp car shadow DETACHED: nearest shadow pixel ${r.nearest.toFixed(0)}px from the car (>26 — gap of lit road between car and shadow)`);

    const pass = fails.length === 0;
    return {
        pass,
        message: pass
            ? `ramp car shadow attached: ${r.shadowCount} shadow px, nearest ${r.nearest.toFixed(0)}px from the car (touching), reaching ${r.farthest.toFixed(0)}px (renderLayer=${r.rl?.toFixed?.(2) ?? r.rl}, lo=${r.lo}/hi=${r.hi})`
            : `${fails.join(' | ')} | DBG carScreen=${JSON.stringify(r.carScreen)} shadowCount=${r.shadowCount} nearest=${r.nearest} far=${r.farthest} road=${r.roadCount}`,
    };
}
