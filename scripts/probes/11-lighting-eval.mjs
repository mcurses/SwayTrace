/**
 * Probe E26 — Lighting verification harness.
 *
 * Uses the existing ramp-eval fixture (9-node oval, mixed layer 0 + 2
 * with two ramps). Sets midnight, renders, samples pixels, asserts
 * C1–C9 conditions on actual rendered output, records measured +
 * threshold per assertion in `lighting-eval/checklist.json`.
 *
 * The probe IS the spec — per the user's 2026-05-31 directive we
 * iterate on lighting code until exit code is 0, without per-screenshot
 * questions.
 */

import { writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';

const TRACK_ID = 'custom_rampeval';

export async function run({ page, outDir }) {
    const subdir = path.join(outDir, 'lighting-eval');
    await mkdir(subdir, { recursive: true });

    const result = await page.evaluate(async (args) => {
        const a = window.__SWAYTRACE_AGENT__;
        const asserts = [];
        const record = (id, description, measured, threshold, passed, note) =>
            asserts.push({ id, description, measured, threshold, passed, note });
        const lumSum = (p) => (p?.r ?? 0) + (p?.g ?? 0) + (p?.b ?? 0);

        // --- Load the ramp-eval fixture (known multi-layer scene) ---
        const g = a.game;
        g.loadTrack(args.trackId);
        a.enterPlayMode();
        // Settle: load + chunk + bake.
        for (let i = 0; i < 30; i++) a.renderOnce();
        a.rebakeLighting();
        for (let i = 0; i < 5; i++) a.renderOnce();

        const lampsAll = a.getStreetLamps();
        const cps = g.track.checkpoints || [];
        const csA = g.track.getCenterlineForSpawn();
        const annotations = g.track['centerlineAnnotations'];

        // Layer-0 lamps only for the basic tests (single receiver layer).
        const lamps0 = lampsAll.filter(l => l.layer === 1); // lamp layer = roadLayer + 1
        const lamps2 = lampsAll.filter(l => l.layer === 3); // road layer 2 → lamp layer 3
        const lampLayers = [...new Set(lampsAll.map(l => l.layer))].sort();

        record('C0', 'lamps placed across road layers',
            {
                totalLamps: lampsAll.length,
                lampLayers,
                lampsLayer0Road: lamps0.length,
                lampsLayer2Road: lamps2.length,
                firstLamp: lampsAll[0] ?? null,
            },
            { mustHave: 'lamps on at least 2 distinct layers' },
            lampLayers.length >= 2 && lampsAll.length > 0,
            lampsAll.length === 0 ? 'no lamps placed' : null);

        if (lamps0.length === 0 || cps.length === 0) {
            return { asserts, screenshots: {} };
        }

        // --- pick a target lamp on layer 0 + the nearest checkpoint ---
        // Filter checkpoints to those on layer-0 stretches (where both
        // ring intersections lie in a layer-0 sample's vicinity). For
        // simplicity: find the checkpoint nearest each layer-0 lamp.
        function nearestCp(x, y) {
            let bi = 0, bd = Infinity;
            for (let i = 0; i < cps.length; i++) {
                const mx = (cps[i].a.x + cps[i].b.x) * 0.5;
                const my = (cps[i].a.y + cps[i].b.y) * 0.5;
                const d2 = (mx - x) * (mx - x) + (my - y) * (my - y);
                if (d2 < bd) { bd = d2; bi = i; }
            }
            return { idx: bi, cp: cps[bi], distance: Math.sqrt(bd) };
        }

        // Find a layer-0 lamp where the nearest checkpoint is close (a
        // well-aligned spot for the basic tests).
        let target = null;
        let bestDist = Infinity;
        for (const l of lamps0) {
            const { idx, cp, distance } = nearestCp(l.x, l.y);
            // Pick the checkpoint with smallest lamp-to-checkpoint distance,
            // and prefer one with checkpoint endpoints |a-b| < 600 (an
            // ordinary road segment, not a wide ramp).
            const roadW = Math.hypot(cp.b.x - cp.a.x, cp.b.y - cp.a.y);
            if (roadW > 600) continue;
            if (distance < bestDist) {
                bestDist = distance;
                target = { lamp: l, cpIdx: idx, cp, roadW };
            }
        }
        if (!target) target = { lamp: lamps0[0], cpIdx: nearestCp(lamps0[0].x, lamps0[0].y).idx, cp: cps[nearestCp(lamps0[0].x, lamps0[0].y).idx], roadW: 0 };

        const { lamp: targetLamp, cp: tCp } = target;
        const anchorX = (tCp.a.x + tCp.b.x) * 0.5;
        const anchorY = (tCp.a.y + tCp.b.y) * 0.5;
        const cpVx = tCp.b.x - tCp.a.x;
        const cpVy = tCp.b.y - tCp.a.y;
        const cpLen = Math.hypot(cpVx, cpVy) || 1;
        const nxn = cpVx / cpLen, nyn = cpVy / cpLen;        // normal (across road)
        const txn = -nyn, tyn = nxn;                          // tangent (along road)
        const localHalfW = cpLen * 0.5;
        // direction lamp→anchor along normal:
        const inwardN = ((anchorX - targetLamp.x) * nxn + (anchorY - targetLamp.y) * nyn) > 0 ? +1 : -1;
        const lampNx = -inwardN * nxn;
        const lampNy = -inwardN * nyn;

        const debugAnchor = { anchorX, anchorY, localHalfW, lamp: targetLamp };

        // --- Configure camera + player at anchor ---
        a.setLocalCarPose(anchorX, anchorY, 0, 0, 0, 0);
        a.setCameraTarget(anchorX, anchorY);

        // === MIDNIGHT samples ===
        a.setTimeOfDay(0);
        for (let i = 0; i < 5; i++) a.renderOnce();
        const midnightShot = a.dumpComposite();

        const sampOn = a.samplePixelComposite(anchorX, anchorY);
        const sampFarAlong = a.samplePixelComposite(anchorX + txn * 400, anchorY + tyn * 400);
        const sampVoid = a.samplePixelComposite(anchorX + lampNx * localHalfW * 6, anchorY + lampNy * localHalfW * 6);
        const sampR0   = a.samplePixelComposite(anchorX, anchorY);
        const sampR80  = a.samplePixelComposite(anchorX + txn * 80, anchorY + tyn * 80);
        const sampR160 = a.samplePixelComposite(anchorX + txn * 160, anchorY + tyn * 160);
        const sampR320 = a.samplePixelComposite(anchorX + txn * 320, anchorY + tyn * 320);

        // === NOON samples (for C1/C3) ===
        a.setTimeOfDay(0.5);
        for (let i = 0; i < 5; i++) a.renderOnce();
        const noonShot = a.dumpComposite();
        const sampOn_noon = a.samplePixelComposite(anchorX, anchorY);
        const sampVoid_noon = a.samplePixelComposite(anchorX + lampNx * localHalfW * 6, anchorY + lampNy * localHalfW * 6);

        // === NEAR-NOON for C1 invariance ===
        a.setTimeOfDay(0.499);
        for (let i = 0; i < 5; i++) a.renderOnce();
        const sampOn_near = a.samplePixelComposite(anchorX, anchorY);

        // --- C1: noon vs near-noon invariance ---
        record('C1', 'noon vs near-noon invariance (lit canvas off when nightStrength≈0)',
            { delta: Math.abs(lumSum(sampOn_noon) - lumSum(sampOn_near)), noon: sampOn_noon, near: sampOn_near },
            { maxDelta: 4 }, Math.abs(lumSum(sampOn_noon) - lumSum(sampOn_near)) <= 4);

        // --- C2: midnight brightness near lamp vs 400 units along road ---
        record('C2', 'midnight pixel under lamp brighter than 400u along road',
            { delta: lumSum(sampOn) - lumSum(sampFarAlong), on: sampOn, far: sampFarAlong, anchor: debugAnchor },
            { minDelta: 20 }, (lumSum(sampOn) - lumSum(sampFarAlong)) >= 20);

        // --- C3: void unchanged between midnight + noon ---
        record('C3', 'void pixel same at midnight + noon (mask works)',
            { delta: Math.abs(lumSum(sampVoid) - lumSum(sampVoid_noon)), night: sampVoid, noon: sampVoid_noon },
            { maxDelta: 4 }, Math.abs(lumSum(sampVoid) - lumSum(sampVoid_noon)) <= 4);

        // --- C4: lamp at kerb — normal offset near halfW ---
        const dxLA = targetLamp.x - anchorX;
        const dyLA = targetLamp.y - anchorY;
        const c4Offset = Math.abs(dxLA * nxn + dyLA * nyn);
        record('C4', 'lamp normal offset from centerline near halfWidth',
            { offset: c4Offset, halfW: localHalfW, ratio: c4Offset / localHalfW, lamp: targetLamp, anchor: { x: anchorX, y: anchorY } },
            { minRatio: 0.5, maxRatio: 2.0 },
            c4Offset >= localHalfW * 0.5 && c4Offset <= localHalfW * 2.0);

        // --- C6 + C7: car shadow ---
        a.setTimeOfDay(0);
        const carX = targetLamp.x - lampNx * 20;
        const carY = targetLamp.y - lampNy * 20;
        a.setLocalCarPose(carX, carY, 0, 0, 0, 0);
        a.setCameraTarget(carX, carY);
        for (let i = 0; i < 5; i++) a.renderOnce();
        const lDx = carX - targetLamp.x, lDy = carY - targetLamp.y;
        const lL = Math.hypot(lDx, lDy) || 1;
        const sxd = lDx / lL, syd = lDy / lL;
        const shadowProbe = a.samplePixelComposite(carX + sxd * 25, carY + syd * 25);
        const litProbe = a.samplePixelComposite(carX - sxd * 25, carY - syd * 25);
        record('C6', 'car shadow — lit (toward lamp) brighter than shadow (past car)',
            { delta: lumSum(litProbe) - lumSum(shadowProbe), lit: litProbe, shadow: shadowProbe, car: { x: carX, y: carY }, lamp: targetLamp },
            { minDelta: 12 }, (lumSum(litProbe) - lumSum(shadowProbe)) >= 12);

        // Rotate car 90° and re-sample at the SAME world coords.
        a.setLocalCarPose(carX, carY, 0, Math.PI / 2, 0, 0);
        for (let i = 0; i < 5; i++) a.renderOnce();
        const shadowProbe_rot = a.samplePixelComposite(carX + sxd * 25, carY + syd * 25);
        const litProbe_rot = a.samplePixelComposite(carX - sxd * 25, carY - syd * 25);
        const c7Delta = Math.max(
            Math.abs(lumSum(shadowProbe_rot) - lumSum(shadowProbe)),
            Math.abs(lumSum(litProbe_rot) - lumSum(litProbe)),
        );
        record('C7', 'car shadow rotates with car (rotation changes probe pixels)',
            { delta: c7Delta, shadow_rot: shadowProbe_rot, lit_rot: litProbe_rot, shadow_pre: shadowProbe, lit_pre: litProbe },
            { minDelta: 5 }, c7Delta >= 5);

        // --- C8: no pure-white road pixel ---
        a.setLocalCarPose(anchorX, anchorY, 0, 0, 0, 0);
        a.setCameraTarget(anchorX, anchorY);
        for (let i = 0; i < 5; i++) a.renderOnce();
        const c8Samples = [];
        for (let i = 0; i < 12; i++) {
            const angle = (i / 12) * Math.PI * 2;
            c8Samples.push(a.samplePixelComposite(anchorX + Math.cos(angle) * 60, anchorY + Math.sin(angle) * 60));
        }
        const c8Overload = c8Samples.filter(p => p.r >= 250 && p.g >= 250 && p.b >= 250).length;
        record('C8', 'no pure-white road pixel (no runaway lamp accumulation)',
            { overload: c8Overload, n: c8Samples.length, samplesPreview: c8Samples.slice(0, 3) },
            { maxOverload: 0 }, c8Overload === 0);

        // --- C9: monotonic distance falloff ---
        const lum0   = lumSum(sampR0);
        const lum80  = lumSum(sampR80);
        const lum160 = lumSum(sampR160);
        const lum320 = lumSum(sampR320);
        const c9OK = lum0 + 2 >= lum80 && lum80 + 2 >= lum160 && lum160 + 2 >= lum320;
        record('C9', 'distance falloff monotonic along road radial',
            { lum0, lum80, lum160, lum320, r0: sampR0, r80: sampR80, r160: sampR160, r320: sampR320 },
            { monotone: true }, c9OK);

        // --- C5: bridge z-order (layer 2 has lamps too in ramp-eval) ---
        if (lamps2.length > 0) {
            // Find a checkpoint that's on a transition (bridgeOver-ish)
            // OR use a layer-2 lamp's position and sample composite vs
            // layer-0 composite at the same world coord.
            const l2 = lamps2[0];
            a.setTimeOfDay(0);
            a.setLocalCarPose(l2.x, l2.y, 2, 0, 0, 0);
            a.setCameraTarget(l2.x, l2.y);
            for (let i = 0; i < 5; i++) a.renderOnce();
            const onL2 = a.samplePixelScreen(800, 450);
            a.setLocalCarPose(l2.x, l2.y, 0, 0, 0, 0);
            for (let i = 0; i < 5; i++) a.renderOnce();
            const onL0 = a.samplePixelScreen(800, 450);
            record('C5', 'bridge z-order — sampling same screen pixel from layer-0 vs layer-2 perspective differs',
                { delta: Math.abs(lumSum(onL2) - lumSum(onL0)), onL2, onL0, lamp: l2 },
                { minDelta: 5 }, Math.abs(lumSum(onL2) - lumSum(onL0)) >= 5);
        } else {
            record('C5', 'bridge z-order', { skipped: true, reason: 'no layer-2 lamps' }, { minDelta: 5 }, false);
        }

        return { asserts, screenshots: { midnight: midnightShot, noon: noonShot } };
    }, { trackId: TRACK_ID });

    // --- Write JSON + screenshots ---
    const fs = await import('node:fs/promises');
    if (result.screenshots?.midnight) {
        const b64 = result.screenshots.midnight.replace(/^data:image\/png;base64,/, '');
        await fs.writeFile(path.join(subdir, '00-midnight.png'), Buffer.from(b64, 'base64'));
    }
    if (result.screenshots?.noon) {
        const b64 = result.screenshots.noon.replace(/^data:image\/png;base64,/, '');
        await fs.writeFile(path.join(subdir, '01-noon.png'), Buffer.from(b64, 'base64'));
    }
    await writeFile(path.join(subdir, 'checklist.json'), JSON.stringify(result.asserts, null, 2));

    const passed = result.asserts.filter(a => a.passed).length;
    const failed = result.asserts.length - passed;
    const failedIds = result.asserts.filter(a => !a.passed).map(a => a.id).join(', ');
    const message = failed === 0
        ? `${passed}/${result.asserts.length} assertions passed`
        : `${failed}/${result.asserts.length} FAILED — [${failedIds}] — see ${path.join(subdir, 'checklist.json')}`;
    return { pass: failed === 0, message };
}
