/**
 * Probe E15.4 — Mountain brush: terrain features in the bundle render
 * onto the per-layer composite, painted on top of road chunks at their
 * layer. Two mountains are inserted into the AutoFig8 fixture bundle at
 * positions OFF the road; the composite sampled at each mountain
 * center should show a non-grey fill (the mountain), not the road or
 * the black background.
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const __dirname = path.dirname(fileURLToPath(import.meta.url));

export async function run({ page }) {
    const autofig8 = JSON.parse(await readFile(path.resolve(__dirname, 'fixtures/autofig8.json'), 'utf8'));

    const out = await page.evaluate((bundle) => {
        const a = window.__SWAYTRACE_AGENT__;
        const g = a.game;

        // Insert two mountains into the bundle (editor units). The
        // runtime scales by EDITOR_TO_WORLD_SCALE = 6 inside
        // applyExtraRegions, so editor x=80 → world x=480.
        const withMountains = {
            ...bundle,
            terrainFeatures: [
                { id: 'mtn_a', kind: 'mountain', x: 80,  y: 80,  baseLayer: 0, peakLayer: 10, baseRadius: 30, seed: 1 },
                { id: 'mtn_b', kind: 'mountain', x: 220, y: 80,  baseLayer: 0, peakLayer: 10, baseRadius: 30, seed: 2 },
            ],
        };

        a.loadCustomBundle(withMountains);
        g.loadTrack(withMountains.id);
        a.enterPlayMode();
        g.playerManager.ensureLocalPlayer(g.net.socketId, 'Probe', g.session?.carType || null, { x: 0, y: 0, angle: 0 });
        a.suspendRemoteInterp(true);
        a.setPaused(true);

        // Park the car between the two mountains in world coords so the
        // camera frames both and our sample pixels land on-screen.
        const wx = (80 * 6 + 220 * 6) / 2; // editor→world ×6
        const wy = 80 * 6;
        a.setLocalCarPose(wx, wy, 0, 0, 0, 0);
        a.setCameraTarget(wx, wy);
        for (let f = 0; f < 5; f++) a.renderOnce();

        const renderLayers = g.track?.getUsedRenderLayers?.() ?? [];

        // Mountains protrude UP (positive layers) under perspective parallax.
        // Sample at base layer (0, biggest ring, factor=1 — no parallax shift)
        // so the sample XY matches the unscaled render position.
        const px = (editorX) => editorX * 6;
        const pixA = a.samplePixelCompositeForLayer(0, px(80), px(80));
        const pixB = a.samplePixelCompositeForLayer(0, px(220), px(80));
        // Sample between the two so we can compare against background / road.
        const pixMid = a.samplePixelCompositeForLayer(0, px(150), px(80));

        const isRoadGrey = (p) => p && Math.abs(p.r - 60) < 15 && Math.abs(p.g - 60) < 15 && Math.abs(p.b - 60) < 15;
        const isBlack = (p) => p && p.r < 15 && p.g < 15 && p.b < 15;
        const isMountainish = (p) => p && !isRoadGrey(p) && !isBlack(p) && p.a > 0;

        return {
            renderLayers,
            pixA, pixB, pixMid,
            mountainA: isMountainish(pixA),
            mountainB: isMountainish(pixB),
        };
    }, autofig8);

    const pass = out.mountainA && out.mountainB && out.renderLayers.includes(0) && out.renderLayers.includes(10);
    const message = pass
        ? `mountains visible: A=${JSON.stringify(out.pixA)} B=${JSON.stringify(out.pixB)} mid=${JSON.stringify(out.pixMid)}; layers=${out.renderLayers.join('/')}`
        : `mountains NOT visible. pixA=${JSON.stringify(out.pixA)} pixB=${JSON.stringify(out.pixB)} mid=${JSON.stringify(out.pixMid)} layers=${out.renderLayers.join('/')} mountainA=${out.mountainA} mountainB=${out.mountainB}`;
    return { pass, message };
}
