/**
 * Probe E45.5 — model slicer end to end, through the real UI:
 *
 * 1. Build mode → minimal square track.
 * 2. "3D Model" button → import dialog → cone.gltf via the file input →
 *    live slice (three.js lazy chunk) → "Place on map".
 * 3. Assert the saved bundle holds a model feature with a green-ish
 *    bottom slice and a lighter top slice (vertex-color extraction).
 * 4. Play mode: sample the composite at the feature center — the base
 *    slice's color must actually render on the layer canvas.
 * 5. Torus import → a mid slice must keep its hole (cross-section mode).
 * 6. Tree import → canopy slice footprint must be wider than the trunk
 *    slice (undercut survives, no nesting requirement).
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MODELS = path.resolve(__dirname, 'fixtures/models');

function parseHex(hex) {
    return {
        r: parseInt(hex.slice(1, 3), 16),
        g: parseInt(hex.slice(3, 5), 16),
        b: parseInt(hex.slice(5, 7), 16),
    };
}

async function importAndPlace(page, fixtureFile, params = {}) {
    await page.click('button:has-text("3D Model")');
    await page.waitForSelector('text=Drop a .glb / .gltf here', { timeout: 5000 });
    // Optional param tweaks before the file lands (sliceCount etc. use
    // defaults; mask mode is crossSection by default).
    void params;
    await page.setInputFiles('input[accept=".glb,.gltf"]', path.join(MODELS, fixtureFile));
    // First import waits for the lazy three.js chunk + slice; allow 30s.
    await page.waitForSelector('button:has-text("Place on map"):not([disabled])', { timeout: 30000 });
    await page.click('button:has-text("Place on map")');
    await page.waitForSelector('button:has-text("Place on map")', { state: 'detached', timeout: 5000 });
}

export async function run({ page }) {
    const failures = [];
    const note = [];

    // ---- 1. minimal track in build mode ----
    await page.evaluate(() => {
        const a = window.__SWAYTRACE_AGENT__;
        a.enterBuildMode();
        a.clearCenterline();
        a.addNode({ x: 100, y: 100 });
        a.addNode({ x: 500, y: 100 });
        a.addNode({ x: 500, y: 400 });
        a.addNode({ x: 100, y: 400 });
        a.setDefaultWidth(60);
        a.setTrackName('SlicerProbe');
    });

    // ---- 2. cone import through the dialog ----
    await importAndPlace(page, 'cone.gltf');

    // ---- 3. bundle-level assertions for the cone ----
    const coneCheck = await page.evaluate(() => {
        const a = window.__SWAYTRACE_AGENT__;
        const id = a.saveCurrent('SlicerProbe');
        const bundle = a.getBundle(id);
        const models = (bundle?.terrainFeatures ?? []).filter(f => f.kind === 'model');
        if (models.length !== 1) return { error: `expected 1 model feature, got ${models.length}` };
        const f = models[0];
        return {
            id,
            featureX: f.x,
            featureY: f.y,
            baseLayer: f.baseLayer,
            sliceCount: f.slices.length,
            sourceName: f.sourceName,
            bottomColor: f.slices[0]?.fillCss ?? null,
            topColor: f.slices[f.slices.length - 1]?.fillCss ?? null,
            bottomPolyCount: f.slices[0]?.polygons.length ?? 0,
        };
    });
    if (coneCheck.error) failures.push(coneCheck.error);
    else {
        if (coneCheck.sliceCount < 4) failures.push(`cone: only ${coneCheck.sliceCount} slices`);
        if (coneCheck.sourceName !== 'cone.gltf') failures.push(`cone: sourceName=${coneCheck.sourceName}`);
        if (coneCheck.bottomPolyCount !== 1) failures.push(`cone: bottom slice has ${coneCheck.bottomPolyCount} polygons (expected 1)`);
        const bottom = coneCheck.bottomColor ? parseHex(coneCheck.bottomColor) : null;
        const top = coneCheck.topColor ? parseHex(coneCheck.topColor) : null;
        if (!bottom || !(bottom.g > bottom.r + 10 && bottom.g > bottom.b + 10)) {
            failures.push(`cone: bottom slice not green-dominant: ${coneCheck.bottomColor}`);
        }
        if (!top || !bottom || (top.r + top.g + top.b) <= (bottom.r + bottom.g + bottom.b) + 60) {
            failures.push(`cone: top slice not clearly lighter (${coneCheck.bottomColor} → ${coneCheck.topColor})`);
        }
        note.push(`cone ${coneCheck.sliceCount} slices ${coneCheck.bottomColor}→${coneCheck.topColor}`);
    }

    // ---- 4. play-mode composite render check ----
    // All slices stack at the feature center (zero parallax shift when
    // the camera sits exactly on it), so the visible pixel there is the
    // TOP slice. Pin noon so the atmosphere tint is neutral (probe 24
    // established noon parity).
    if (!coneCheck.error) {
        // Root cause of the historical "all-transparent sample" flake:
        // before the websocket connects, g.net.socketId is undefined →
        // ensureLocalPlayer creates nothing → setLocalCarPose no-ops →
        // the camera tracks a car at the origin and the sample lands
        // outside the canvas. Wait for the socket id first.
        await page.waitForFunction(
            () => !!window.__SWAYTRACE_AGENT__?.game?.net?.socketId,
            undefined,
            { timeout: 15000 },
        );
        const pix = await page.evaluate((c) => {
            const a = window.__SWAYTRACE_AGENT__;
            const g = a.game;
            a.enterPlayMode();
            g.loadTrack(c.id);
            g.playerManager.ensureLocalPlayer(g.net.socketId, 'Probe', g.session?.carType || null, { x: 0, y: 0, angle: 0 });
            a.suspendRemoteInterp(true);
            a.setPaused(true);
            a.setTimeOfDay(0.5);
            const wx = c.featureX * 6;
            const wy = c.featureY * 6;
            // Re-pin pose + camera every frame: async session pose
            // restore (E28) can yank the car once after track load.
            let sample = { r: 0, g: 0, b: 0, a: 0 };
            for (let i = 0; i < 20; i++) {
                a.setLocalCarPose(wx, wy, 0, 0, 0, 0);
                a.setCameraTarget(wx, wy);
                a.renderOnce();
                if (i < 4) continue;
                sample = a.samplePixelCompositeForLayer(c.baseLayer, wx, wy);
                if (sample.a > 0) break;
            }
            // Diagnostics: where did the sample land on screen?
            const cam = g.camera?.position ?? { x: NaN, y: NaN };
            const cs = g.canvasSize ?? { width: 0, height: 0 };
            const ws = g.worldScale ?? 1;
            const pivotX = cs.width / (2 * ws) - cam.x;
            const pivotY = cs.height / (2 * ws) - cam.y;
            return {
                ...sample,
                diag: {
                    wx, wy,
                    cam: { x: Math.round(cam.x), y: Math.round(cam.y) },
                    canvas: cs,
                    screen: {
                        x: Math.round(cs.width / 2 + (wx - pivotX) * ws),
                        y: Math.round(cs.height / 2 + (wy - pivotY) * ws),
                    },
                },
            };
        }, coneCheck);
        const want = parseHex(coneCheck.topColor);
        const close = pix && pix.a > 0
            && Math.abs(pix.r - want.r) < 60
            && Math.abs(pix.g - want.g) < 60
            && Math.abs(pix.b - want.b) < 60;
        if (!close) failures.push(`render: composite pixel ${JSON.stringify(pix)} vs top slice ${coneCheck.topColor} diag=${JSON.stringify(pix?.diag)}`);
        else note.push(`rendered pixel ${JSON.stringify(pix)} ≈ top slice ${coneCheck.topColor}`);
        // Back to the editor with the saved draft for the next imports.
        await page.evaluate((c) => {
            const a = window.__SWAYTRACE_AGENT__;
            a.enterBuildMode();
            const bundle = a.getBundle(c.id);
            if (bundle) a.loadCustomBundle(bundle);
        }, coneCheck);
    }

    // ---- 5. torus: hole survives ----
    await importAndPlace(page, 'torus.gltf');
    const torusCheck = await page.evaluate(() => {
        const a = window.__SWAYTRACE_AGENT__;
        const id = a.saveCurrent('SlicerProbe');
        const bundle = a.getBundle(id);
        const torus = (bundle?.terrainFeatures ?? []).filter(f => f.kind === 'model' && f.sourceName === 'torus.gltf')[0];
        if (!torus) return { error: 'torus feature missing after place' };
        const withHoles = torus.slices.filter(s => s.polygons.some(p => (p.holes?.length ?? 0) > 0)).length;
        return { sliceCount: torus.slices.length, withHoles };
    });
    if (torusCheck.error) failures.push(torusCheck.error);
    else if (torusCheck.withHoles === 0) failures.push(`torus: no slice kept its hole (${torusCheck.sliceCount} slices)`);
    else note.push(`torus ${torusCheck.withHoles}/${torusCheck.sliceCount} slices with holes`);

    // ---- 6. tree: canopy wider than trunk ----
    await importAndPlace(page, 'tree.gltf');
    const treeCheck = await page.evaluate(() => {
        const a = window.__SWAYTRACE_AGENT__;
        const id = a.saveCurrent('SlicerProbe');
        const bundle = a.getBundle(id);
        const tree = (bundle?.terrainFeatures ?? []).filter(f => f.kind === 'model' && f.sourceName === 'tree.gltf')[0];
        if (!tree) return { error: 'tree feature missing after place' };
        const width = (slice) => {
            let minX = Infinity, maxX = -Infinity;
            for (const poly of slice.polygons) {
                for (const [x] of poly.outer) {
                    if (x < minX) minX = x;
                    if (x > maxX) maxX = x;
                }
            }
            return maxX - minX;
        };
        const n = tree.slices.length;
        return {
            sliceCount: n,
            trunkWidth: width(tree.slices[0]),
            canopyWidth: width(tree.slices[Math.max(0, n - 2)]),
        };
    });
    if (treeCheck.error) failures.push(treeCheck.error);
    else if (!(treeCheck.canopyWidth > treeCheck.trunkWidth * 2)) {
        failures.push(`tree: canopy ${treeCheck.canopyWidth?.toFixed(3)} not ≫ trunk ${treeCheck.trunkWidth?.toFixed(3)}`);
    } else {
        note.push(`tree trunk ${treeCheck.trunkWidth.toFixed(2)} → canopy ${treeCheck.canopyWidth.toFixed(2)}`);
    }

    const pass = failures.length === 0;
    return {
        pass,
        message: pass ? note.join('; ') : failures.join(' | '),
    };
}
