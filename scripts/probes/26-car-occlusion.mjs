/**
 * Probe E46 — car layer occlusion + environment fade.
 *
 * Places a tall solid sliced-model feature on a layer-0 centerline node
 * of autofig8 (so the car parks ON the road, under the model's upper
 * layers). Asserts:
 *   1. UNDER (car on layer 0): the model's above-car layers FADE toward
 *      MIN_ALPHA (the "bridge transparency" extended to environment), so
 *      the car shows through instead of being hidden by a solid block.
 *   2. ABOVE (car on layer 9, over the whole model): those same layers
 *      do NOT fade (target = 1) — the car renders solidly on top.
 *   3. The composite pixel at the car differs between the two cases
 *      (occlusion changes what wins at the car's screen position).
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const __dirname = path.dirname(fileURLToPath(import.meta.url));

export async function run({ page }) {
    const autofig8 = JSON.parse(await readFile(path.resolve(__dirname, 'fixtures/autofig8.json'), 'utf8'));

    const out = await page.evaluate(async (bundle) => {
        const a = window.__SWAYTRACE_AGENT__;
        const g = a.game;
        await new Promise((r) => {
            const t = setInterval(() => { if (g.net?.socketId) { clearInterval(t); r(); } }, 50);
            setTimeout(r, 8000);
        });

        // Solid model on a layer-0 node → the car parks on real road.
        const node = bundle.centerPath.find((n) => (n.layer ?? 0) === 0) ?? bundle.centerPath[0];
        const SQ = [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]];
        const slices = [];
        for (let i = 0; i < 8; i++) slices.push({ polygons: [{ outer: SQ }], fillCss: '#1188ee' });
        // baseLayer 5 keeps the model's layers (5..12) clear of autofig8's
        // own bridge ramps (layers 1-2), whose ramp-suppress would
        // otherwise cancel the fade — a fixture quirk, not the feature.
        const withModel = {
            ...bundle,
            terrainFeatures: [{
                id: 'occl_probe', kind: 'model',
                x: node.x, y: node.y, scale: 140, yawDeg: 0,
                baseLayer: 5, layerGap: 1, slices,
            }],
        };

        a.loadCustomBundle(withModel);
        g.loadTrack(withModel.id);
        a.enterPlayMode();
        g.playerManager.ensureLocalPlayer(g.net.socketId, 'Probe', g.session?.carType || null, { x: 0, y: 0, angle: 0 });
        a.suspendRemoteInterp(true);
        a.setPaused(true);
        a.setTimeOfDay(0.5);

        const wx = node.x * 6, wy = node.y * 6; // EDITOR_TO_WORLD_SCALE
        const lpRef = g.playerManager.getLocalPlayer();
        const settle = (layer) => {
            for (let i = 0; i < 90; i++) {
                a.setLocalCarPose(wx, wy, layer, 0, 0, 0);
                // render() interpolates car.position between prevPos and the
                // set pose; pin prevPos so the rendered (and fade-sampled)
                // position is exactly (wx, wy) under pause.
                if (lpRef?.car) {
                    lpRef.car.prevPos.x = wx;
                    lpRef.car.prevPos.y = wy;
                    lpRef.car.prevAngle = 0;
                }
                a.setCameraTarget(wx, wy);
                a.renderOnce();
            }
        };

        const ownDist = g.track.distanceToLayerChunks(wx, wy, 0);

        // UNDER the model (car on layer 0).
        settle(0);
        const underAlphas = a.getLayerAlphas();
        const underPix = a.samplePixelCompositeForLayer(0, wx, wy);
        const diag = { wx, wy, distAtCarLayer0: +g.track.distanceToLayerChunks(wx, wy, 0).toFixed(0) };

        // ON TOP of the model (car on layer 13, above its layers 5..12).
        settle(13);
        const aboveAlphas = a.getLayerAlphas();
        const abovePix = a.samplePixelCompositeForLayer(0, wx, wy);

        return { node, ownDist, underAlphas, aboveAlphas, underPix, abovePix, diag };
    }, autofig8);

    const modelLayers = [5, 6, 7, 8];
    const fadedUnder = modelLayers.filter((L) => (out.underAlphas[String(L)] ?? out.underAlphas[L] ?? 1) < 0.6);
    const solidAbove = modelLayers.filter((L) => (out.aboveAlphas[String(L)] ?? out.aboveAlphas[L] ?? 0) > 0.9);
    const pixelChanged =
        Math.abs(out.underPix.r - out.abovePix.r) +
        Math.abs(out.underPix.g - out.abovePix.g) +
        Math.abs(out.underPix.b - out.abovePix.b) > 30;

    const fails = [];
    if (out.ownDist > 0) fails.push(`car not on road (distanceToLayerChunks=${out.ownDist.toFixed(0)} > 0) — fixture node off-road`);
    if (fadedUnder.length < modelLayers.length) {
        const got = modelLayers.map((L) => `${L}:${(out.underAlphas[String(L)] ?? out.underAlphas[L]).toFixed(2)}`).join(',');
        fails.push(`model layers did NOT fade under the car (want <0.6, got ${got})`);
    }
    if (solidAbove.length < modelLayers.length) {
        const got = modelLayers.map((L) => `${L}:${(out.aboveAlphas[String(L)] ?? out.aboveAlphas[L]).toFixed(2)}`).join(',');
        fails.push(`model layers should be solid when car is on top (want >0.9, got ${got})`);
    }
    if (!pixelChanged) fails.push(`composite at car identical under vs above (no occlusion change): ${JSON.stringify(out.underPix)} vs ${JSON.stringify(out.abovePix)}`);

    const pass = fails.length === 0;
    return {
        pass,
        message: pass
            ? `fade-under=${modelLayers.map((L) => (out.underAlphas[String(L)] ?? out.underAlphas[L]).toFixed(2)).join('/')} solid-above ok; occlusion pixel under=${JSON.stringify(out.underPix)} above=${JSON.stringify(out.abovePix)}`
            : fails.join(' | ') + ' :: diag=' + JSON.stringify(out.diag),
        diag: out.diag,
    };
}
