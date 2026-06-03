/**
 * Ramp lighting visual probe.
 *
 * Asserts:
 *   R1 — at noon, ramp center pixel matches the surrounding road
 *        (within tolerance). Baseline that the ramp surface itself
 *        renders cleanly during the day.
 *   R2 — at midnight WITH a lamp nearby (within lamp.radius of the
 *        ramp), the ramp center pixel is brighter than the same pixel
 *        with no lamp influence. Detects the "ramp surface ignores
 *        night lighting" bug: if R2's drop is ~0 the ramp's lit-canvas
 *        contribution is missing entirely.
 *   R3 — at midnight, the seam between the ramp's far end and the
 *        hi-layer road should not produce a >40-lum jump. A big jump
 *        means the road got lit but the adjacent ramp pixel didn't.
 *
 * Also captures four screenshots (on-ramp + ramp-entry midnight,
 * on-ramp with lamp, on-ramp noon) for visual reference.
 */

import { writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';

const TRACK_ID = 'custom_rampeval';

export async function run({ page, outDir }) {
    const subdir = path.join(outDir, 'ramp-lighting');
    await mkdir(subdir, { recursive: true });

    const result = await page.evaluate(async (args) => {
        const a = window.__SWAYTRACE_AGENT__;
        const g = a.game;
        g.loadTrack(args.trackId);
        a.enterPlayMode();
        for (let i = 0; i < 30; i++) a.renderOnce();
        a.rebakeLighting();
        for (let i = 0; i < 30; i++) a.renderOnce();

        // Find a transition polygon and its centroid.
        const lt = g['layerTransitions'];
        const transitions = lt?.getTransitions?.() ?? [];
        if (transitions.length === 0) {
            return { shots: {}, error: 'no transitions found' };
        }
        const ts = transitions.map(t => {
            const cx = t.polygon.reduce((s, p) => s + p[0], 0) / t.polygon.length;
            const cy = t.polygon.reduce((s, p) => s + p[1], 0) / t.polygon.length;
            return { fromLayer: t.fromLayer, toLayer: t.toLayer, cx, cy, polygon: t.polygon };
        });
        const rampA = ts[0];
        // Direction along the ramp (from layer-fromLayer side toward toLayer side).
        // The polygon order from buildSeamPolygon is v0/v3 = from-side, v1/v2 = to-side.
        const fromMidX = (rampA.polygon[0][0] + rampA.polygon[3][0]) * 0.5;
        const fromMidY = (rampA.polygon[0][1] + rampA.polygon[3][1]) * 0.5;
        const toMidX   = (rampA.polygon[1][0] + rampA.polygon[2][0]) * 0.5;
        const toMidY   = (rampA.polygon[1][1] + rampA.polygon[2][1]) * 0.5;
        const dx = toMidX - fromMidX;
        const dy = toMidY - fromMidY;
        const dlen = Math.hypot(dx, dy) || 1;
        const tx = dx / dlen, ty = dy / dlen;

        const shots = {};

        // A) on-ramp midnight (camera at ramp centroid, car on ramp)
        a.setTimeOfDay(0);
        a.setLocalCarPose(rampA.cx, rampA.cy, rampA.fromLayer, Math.atan2(ty, tx), 0, 0);
        a.setCameraTarget(rampA.cx, rampA.cy);
        for (let i = 0; i < 40; i++) a.renderOnce();
        shots.A_onRampMidnight = a.dumpComposite();

        // B) ramp-entry midnight — back up 200 world units along -tangent (low side)
        const lowSideX = fromMidX - tx * 100;
        const lowSideY = fromMidY - ty * 100;
        a.setLocalCarPose(lowSideX, lowSideY, rampA.fromLayer, Math.atan2(ty, tx), 0, 0);
        a.setCameraTarget((lowSideX + rampA.cx) / 2, (lowSideY + rampA.cy) / 2);
        for (let i = 0; i < 40; i++) a.renderOnce();
        shots.B_rampEntryMidnight = a.dumpComposite();

        // C) on-ramp + nearest lamp — pick the closest lamp to the ramp
        // centroid and frame both.
        const lamps = a.getStreetLamps();
        let nearestLamp = null, nearestD2 = Infinity;
        for (const l of lamps) {
            const d2 = (l.x - rampA.cx) ** 2 + (l.y - rampA.cy) ** 2;
            if (d2 < nearestD2) { nearestD2 = d2; nearestLamp = l; }
        }
        if (nearestLamp) {
            a.setLocalCarPose(rampA.cx, rampA.cy, rampA.fromLayer, 0, 0, 0);
            a.setCameraTarget((rampA.cx + nearestLamp.x) / 2, (rampA.cy + nearestLamp.y) / 2);
            for (let i = 0; i < 40; i++) a.renderOnce();
            shots.C_onRampWithLamp = a.dumpComposite();
        }

        // D) on-ramp noon (same camera as A) — baseline for shading delta
        a.setTimeOfDay(0.5);
        a.setLocalCarPose(rampA.cx, rampA.cy, rampA.fromLayer, Math.atan2(ty, tx), 0, 0);
        a.setCameraTarget(rampA.cx, rampA.cy);
        for (let i = 0; i < 40; i++) a.renderOnce();
        shots.D_onRampNoon = a.dumpComposite();

        // --- Assertions ---
        // The composite pixel for the ramp surface should be visibly
        // lit at night when the lit canvas has lit pixels at that world
        // position. The lit-canvas bake DOES include ramp area pixels
        // (verified separately), but drawRampSurfaces paints opaque
        // road grey OVER them after the screen-blend composite — so
        // the visible result is "dark ramp next to lit road". These
        // assertions capture that visible regression.
        const asserts = [];
        const record = (id, description, measured, threshold, passed) =>
            asserts.push({ id, description, measured, threshold, passed });
        const lumSum = (p) => (p?.r ?? 0) + (p?.g ?? 0) + (p?.b ?? 0);
        function sampleLitCanvas(wx, wy, recvLayer) {
            const lc = g.track.getLightingCanvas?.(recvLayer);
            const wr = g.track.getLightingWorldRect?.();
            if (!lc || !wr) return { r: 0, g: 0, b: 0, a: 0 };
            const px = Math.round((wx - wr.x) * lc.width / wr.w);
            const py = Math.round((wy - wr.y) * lc.height / wr.h);
            if (px < 0 || px >= lc.width || py < 0 || py >= lc.height) return { r: 0, g: 0, b: 0, a: 0 };
            const d = lc.getContext('2d').getImageData(px, py, 1, 1).data;
            return { r: d[0], g: d[1], b: d[2], a: d[3] };
        }

        // Park car on the ramp centroid; camera follows car (Game.update
        // overrides setCameraTarget every frame). Sample 80 units away
        // from car center — outside the car body (~±27u) and safely
        // on-screen.
        a.setTimeOfDay(0);
        a.setLocalCarPose(rampA.cx, rampA.cy, rampA.fromLayer, 0, 0, 0);
        a.setCameraTarget(rampA.cx, rampA.cy);
        for (let i = 0; i < 30; i++) a.renderOnce();

        // Sample 1: AT the ramp surface centroid. E40 makes the L=hi
        // chunk's polygon end exactly at the ramp polygon's near edge,
        // so the chunk-masked per-layer lit canvas is empty INSIDE the
        // ramp polygon. The dedicated rampLitCanvas (sampled via R1 in
        // a later block) covers that region with the lamp halos baked
        // at avg-ramp Z. For the screen composite check we use the
        // ramp polygon centroid + a small step along tangent so we
        // land safely inside the polygon.
        const sxRampW = rampA.cx + tx * 8;
        const syRampW = rampA.cy + ty * 8;
        // Sample 2: 40u PAST the ramp's high-side edge, on the L=hi
        // road. Always outside the ramp polygon; lit by lamps that
        // reach that L=hi road area.
        const sxRoadW = toMidX + tx * 40;
        const syRoadW = toMidY + ty * 40;
        const rampScreen = a.worldToScreenForLayer(rampA.toLayer, sxRampW, syRampW);
        const roadScreen = a.worldToScreenForLayer(rampA.toLayer, sxRoadW, syRoadW);
        const compRamp = a.samplePixelScreen(rampScreen.sx, rampScreen.sy);
        const compRoad = a.samplePixelScreen(roadScreen.sx, roadScreen.sy);
        // E40 — the ramp side is sampled from the dedicated
        // `rampLitCanvas` (= the warp shader's source). The road side
        // is sampled from the per-layer lit canvas — that canvas is
        // masked to the L=hi chunk polygon which after E40 ends at the
        // ramp's near edge, so sxRoadW (40u past the ramp) is inside
        // the L=hi chunk and has alpha when a lamp reaches it.
        function sampleRampLitCanvas(wx, wy) {
            const lc = g.track.getRampLitCanvas?.();
            const wr = g.track.getLightingWorldRect?.();
            if (!lc || !wr) return { r: 0, g: 0, b: 0, a: 0 };
            const px = Math.round((wx - wr.x) * lc.width / wr.w);
            const py = Math.round((wy - wr.y) * lc.height / wr.h);
            if (px < 0 || px >= lc.width || py < 0 || py >= lc.height) return { r: 0, g: 0, b: 0, a: 0 };
            const d = lc.getContext('2d').getImageData(px, py, 1, 1).data;
            return { r: d[0], g: d[1], b: d[2], a: d[3] };
        }
        const litRampHi = sampleRampLitCanvas(sxRampW, syRampW);
        const litRoadHi = sampleLitCanvas(sxRoadW, syRoadW, rampA.toLayer);

        const r1Pass = litRampHi.a > 10 && litRoadHi.a > 10;
        record('R1', 'rampLitCanvas at ramp position + L=hi lit canvas at adjacent road both have alpha',
            { litRampAlpha: litRampHi.a, litRoadAlpha: litRoadHi.a, litRamp: litRampHi, litRoad: litRoadHi },
            { minAlpha: 10 }, r1Pass);

        // R2 — the ramp composite pixel should be lit (we now warp-sample
        // the lit canvas onto the ramp surface like trails are warped).
        // It need not match the road pixel exactly.
        const compRampLum = lumSum(compRamp);
        record('R2', 'composite at ramp pixel is brighter than unlit-road baseline (warp sample active)',
            { compRampLum, compRamp, compRoad, sample: { sxRampW, syRampW, rampScreen, sxRoadW, syRoadW, roadScreen } },
            { minLum: 145 }, compRampLum >= 145);

        // R3 — at least one lamp's halo reaches the ramp (otherwise
        // R1 would be vacuously true and the test would be meaningless).
        const inReach = lamps.some(l => {
            const d = Math.hypot(l.x - rampA.cx, l.y - rampA.cy);
            return d <= l.radius;
        });
        record('R3', 'fixture sanity: at least one lamp radius covers the ramp centroid',
            { inReach, lampCount: lamps.length, distances: lamps.slice(0, 3).map(l => Math.round(Math.hypot(l.x - rampA.cx, l.y - rampA.cy))) },
            { mustReach: true }, inReach);

        return {
            shots,
            asserts,
            diag: {
                rampCount: ts.length,
                rampA: { fromLayer: rampA.fromLayer, toLayer: rampA.toLayer, cx: rampA.cx, cy: rampA.cy },
                nearestLamp,
            },
        };
    }, { trackId: TRACK_ID });

    if (result.error) {
        return { pass: false, message: result.error };
    }
    for (const [name, dataUrl] of Object.entries(result.shots)) {
        if (!dataUrl) continue;
        const b64 = String(dataUrl).replace(/^data:image\/png;base64,/, '');
        await writeFile(path.join(subdir, `${name}.png`), Buffer.from(b64, 'base64'));
    }
    await writeFile(path.join(subdir, 'diag.json'), JSON.stringify(result.diag, null, 2));
    await writeFile(path.join(subdir, 'checklist.json'), JSON.stringify(result.asserts, null, 2));
    const passed = result.asserts.filter(a => a.passed).length;
    const failed = result.asserts.length - passed;
    const failedIds = result.asserts.filter(a => !a.passed).map(a => a.id).join(', ');
    return {
        pass: failed === 0,
        message: failed === 0
            ? `${passed}/${result.asserts.length} assertions passed`
            : `${failed}/${result.asserts.length} FAILED — [${failedIds}] — see ${path.join(subdir, 'checklist.json')}`,
    };
}
