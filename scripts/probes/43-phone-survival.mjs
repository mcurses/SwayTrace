/**
 * Probe E62 — what a track load costs, and that it shows the same road.
 *
 * For each fixture track it records:
 *   - how often the per-layer road canvases were built during one load
 *     (must be 1; it was 2, and 3 at boot, before E62.4),
 *   - a hash of every road canvas's pixels (compare runs before and after a
 *     rendering change: equal hashes mean the same picture),
 *   - the canvas-memory report after the load.
 * Writes phone-survival/report.json.
 */

import { writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';

const TRACKS = [
    { id: 'custom_qceju9r0v', label: 'autofig8' },
    { id: 'custom_agmsieqs7', label: 'user-new-track' },
    { id: 'custom_qceju9r0v', label: 'autofig8 again (switch back)' },
];

export async function run({ page, outDir }) {
    const subdir = path.join(outDir, 'phone-survival');
    await mkdir(subdir, { recursive: true });
    const failures = [];
    const report = { loads: [] };

    report.boot = await page.evaluate(() => {
        const pm0 = window.__SWAYTRACE_AGENT__.game.playerManager;
        window.__removals = [];
        const rm = pm0.removePlayer;
        pm0.removePlayer = function (id) {
            window.__removals.push({ id, local: pm0.getLocalPlayer()?.id, socket: window.__SWAYTRACE_AGENT__.game.net?.socketId, t: Math.round(performance.now()), stack: new Error().stack.split('\n').slice(2, 6).map((l) => l.trim().slice(0, 110)) });
            return rm.apply(this, arguments);
        };
        const life = window.__SWAYTRACE_AGENT__.game.trackLifecycle;
        return { buildsSinceStart: life.getSurfaceBuildCount ? life.getSurfaceBuildCount() : null };
    });

    for (const t of TRACKS) {
        const r = await page.evaluate((args) => {
            const a = window.__SWAYTRACE_AGENT__;
            const g = a.game;
            const life = g.trackLifecycle;
            const before = [...(g.trackLayerCanvases?.values() ?? [])].map((s) => s.canvas);
            let builds = 0;
            const original = life.renderLayerCanvases;
            life.renderLayerCanvases = function () { builds++; return original.apply(this, arguments); };
            // GL contexts the load creates (the lighting bake's), and whether
            // each one has been given back by the time the load returns.
            const glContexts = [];
            const getContext = HTMLCanvasElement.prototype.getContext;
            HTMLCanvasElement.prototype.getContext = function (kind) {
                const ctx = getContext.apply(this, arguments);
                if (kind === 'webgl2' && ctx && !glContexts.some((e) => e.ctx === ctx)) {
                    glContexts.push({ ctx, w: this.width, h: this.height });
                }
                return ctx;
            };
            const t0 = performance.now();
            g.loadTrack(args.id);
            HTMLCanvasElement.prototype.getContext = getContext;
            const loadMs = performance.now() - t0;
            life.renderLayerCanvases = original;
            a.renderOnce();
            const layers = [];
            for (const [layer, s] of g.trackLayerCanvases) {
                const c = s.canvas;
                const data = new Uint32Array(c.getContext('2d').getImageData(0, 0, c.width, c.height).data.buffer);
                let h = 2166136261;
                for (let i = 0; i < data.length; i++) { h ^= data[i]; h = Math.imul(h, 16777619); }
                layers.push({ layer, w: c.width, h: c.height, hash: (h >>> 0).toString(16) });
            }
            const hashOf = (c) => {
                const d = new Uint32Array(c.getContext('2d').getImageData(0, 0, c.width, c.height).data.buffer);
                let h = 2166136261, lit = 0;
                for (let i = 0; i < d.length; i++) { h ^= d[i]; h = Math.imul(h, 16777619); if (d[i] !== 0) lit++; }
                return { w: c.width, h: c.height, hash: (h >>> 0).toString(16), litPixels: lit };
            };
            const lighting = [];
            for (const { layer } of layers) {
                const c = g.track.getLightingCanvas(layer);
                if (c && c.width > 0) lighting.push({ what: `layer ${layer}`, ...hashOf(c) });
            }
            const rampLit = g.track.getRampLitCanvas();
            if (rampLit && rampLit.width > 0) lighting.push({ what: 'ramps', ...hashOf(rampLit) });
            return {
                lighting,
                lightingBake: g.track.getLightingBakeReport ? g.track.getLightingBakeReport() : null,
                glContextsCreated: glContexts.map((e) => `${e.w}x${e.h}`),
                glContextsStillHeld: glContexts.filter((e) => !e.ctx.isContextLost()).length,
                builds,
                loadMs: Math.round(loadMs),
                previousSurfacesEmptied: before.length === 0 ? null : before.every((c) => c.width === 0),
                layers,
                memory: a.dumpCanvasMemory(),
            };
        }, t);
        report.loads.push({ label: t.label, ...r });
        if (r.builds !== 1) failures.push(`${t.label}: road canvases built ${r.builds} times in one load (want 1)`);
        if (r.previousSurfacesEmptied === false) failures.push(`${t.label}: the previous track's road canvases were not emptied`);
        if (r.glContextsStillHeld > 0) failures.push(`${t.label}: the load left ${r.glContextsStillHeld} GL context(s) of ${r.glContextsCreated.length} alive`);
        if (r.glContextsCreated.length > 1) failures.push(`${t.label}: the load created ${r.glContextsCreated.length} GL contexts (${r.glContextsCreated.join(', ')}), want at most 1`);
        if (r.lightingBake?.failure) failures.push(`${t.label}: lighting bake failed (${r.lightingBake.failure})`);
        if (r.layers.length === 0) failures.push(`${t.label}: no road canvases after the load`);
    }

    const first = report.loads[0], again = report.loads[2];
    if (JSON.stringify(first.layers) !== JSON.stringify(again.layers)) {
        failures.push('loading the same track twice gave different road pixels');
    }

    // A ramp with skid marks on it, camera parked on the ramp: the picture,
    // the canvases a frame creates, and the bytes a frame sends to the GPU.
    report.rampFrame = await page.evaluate(() => {
        const a = window.__SWAYTRACE_AGENT__;
        const g = a.game;
        const playersAtStart = Object.keys(g.playerManager.players);
        const ramps = a.getRampDiagnostics();
        if (ramps.length === 0) return { ramps: 0 };
        const ramp = ramps[0];
        const lo = Math.min(ramp.fromLayer, ramp.toLayer);
        const cx = ramp.polygon.reduce((n, p) => n + p[0], 0) / ramp.polygon.length;
        const cy = ramp.polygon.reduce((n, p) => n + p[1], 0) / ramp.polygon.length;
        a.setPaused(true);
        a.suspendRemoteInterp(true);
        // Skid marks along both diagonals of the ramp polygon, the way the other trail probes lay them.
        const diagonal = (from, to, h) => Array.from({ length: 40 }, (_, i) => ({
            x: ramp.polygon[from][0] + (ramp.polygon[to][0] - ramp.polygon[from][0]) * (i / 39),
            y: ramp.polygon[from][1] + (ramp.polygon[to][1] - ramp.polygon[from][1]) * (i / 39),
            layer: lo,
            stampColor: { h, s: 1, b: 1, a: 0.7 },
        }));
        const drive = a.simulateDrive([...diagonal(0, 2, 200), ...diagonal(1, 3, 40)], { forceRender: true });
        a.pinCameraToWorld(cx, cy, 8);
        let canvasesCreated = 0;
        const createElement = document.createElement;
        document.createElement = function (tag) {
            if (String(tag).toLowerCase() === 'canvas') canvasesCreated++;
            return createElement.apply(this, arguments);
        };
        const FRAMES = 10;
        for (let i = 0; i < FRAMES; i++) a.renderOnce();
        document.createElement = createElement;
        // Time to draw one frame with the ramp on screen (the page's own loop is paused).
        const frameTimes = [];
        for (let i = 0; i < 120; i++) { const t0 = performance.now(); a.renderOnce(); frameTimes.push(performance.now() - t0); }
        frameTimes.sort((p, q) => p - q);
        const frameMs = { median: +frameTimes[60].toFixed(2), p95: +frameTimes[114].toFixed(2), max: +frameTimes[119].toFixed(2) };
        const xs = ramp.polygon.map((p) => p[0]), ys = ramp.polygon.map((p) => p[1]);
        const bx0 = Math.min(...xs), bx1 = Math.max(...xs), by0 = Math.min(...ys), by1 = Math.max(...ys);
        // The copy of the trail under the ramp, made into a new canvas and into a
        // reused one that still holds other content (same size, then another size):
        // all three must hold the same pixels. (A whole-screen hash is no use here,
        // the screen differs from run to run.)
        const trailsLo = [...g.trailsByLayer].find(([layer]) => Number(layer) === lo)?.[1];
        if (!trailsLo) {
            const pm = g.playerManager, lp = pm.getLocalPlayer();
            return { ramps: ramps.length, error: `the skid marks were not drawn: local player ${lp ? 'present' : 'missing'}, ${lp?.pendingTrailStamps.length ?? '-'} stamp(s) still waiting, local player ${lp && Object.values(pm.players ?? {}).includes(lp) ? 'is' : 'is not'} in the player list (${Object.keys(pm.players ?? {}).length} player(s)), build mode ${a.isInBuildMode()}`, removals: window.__removals, playersAtStart };
        }
        const pixels = (c) => c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
        const same = (p, q) => p.length === q.length && p.every((v, k) => v === q[k]);
        const dirty = (w, h) => {
            const c = document.createElement('canvas');
            c.width = w; c.height = h;
            const x = c.getContext('2d');
            x.fillStyle = '#f0f'; x.fillRect(0, 0, w, h);
            return c;
        };
        const fresh = trailsLo.extractRegionAsCanvas(bx0, by0, bx1 - bx0, by1 - by0);
        const freshPixels = pixels(fresh);
        const reuseSameSize = pixels(trailsLo.extractRegionAsCanvas(bx0, by0, bx1 - bx0, by1 - by0, dirty(fresh.width, fresh.height)));
        const reuseOtherSize = pixels(trailsLo.extractRegionAsCanvas(bx0, by0, bx1 - bx0, by1 - by0, dirty(fresh.width + 37, fresh.height + 11)));
        let paintedPixels = 0;
        for (let k = 3; k < freshPixels.length; k += 4) if (freshPixels[k] > 0) paintedPixels++;
        const chain = g.worldRenderer?.glChain;
        const bytes = chain?.getUploadBytesThisFrame ? { ...chain.getUploadBytesThisFrame() } : null;
        const trailLayersWithPaint = [];
        for (const [layer, trails] of g.trailsByLayer ?? []) {
            let painted = false;
            trails.forEachAllocatedTile((tile, ox, oy) => {
                const x0 = Math.max(bx0, ox), x1 = Math.min(bx1, ox + tile.width);
                const y0 = Math.max(by0, oy), y1 = Math.min(by1, oy + tile.height);
                if (painted || x1 - x0 < 1 || y1 - y0 < 1) return;
                const d = tile.getContext('2d').getImageData(Math.floor(x0 - ox), Math.floor(y0 - oy), Math.floor(x1 - x0), Math.floor(y1 - y0)).data;
                for (let k = 3; k < d.length; k += 4) if (d[k] > 0) { painted = true; break; }
            });
            if (painted) trailLayersWithPaint.push(layer);
        }
        return {
            ramps: ramps.length,
            stampsEmitted: drive.stampsEmitted,
            rampLayers: [ramp.fromLayer, ramp.toLayer],
            trailOnRamp: trailLayersWithPaint.length > 0,
            trailLayersWithPaint,
            trailTilesByLayer: [...(g.trailsByLayer ?? [])].map(([layer, t]) => { let n = 0; t.forEachAllocatedTile(() => { n++; }); return `${layer}:${n}`; }),
            canvasesCreatedPerFrame: canvasesCreated / FRAMES,
            trailCopy: { width: fresh.width, height: fresh.height, paintedPixels, reuseSameSizeIdentical: same(freshPixels, reuseSameSize), reuseOtherSizeIdentical: same(freshPixels, reuseOtherSize) },
            gpuUploadBytesLastFrame: bytes,
            frameMs,
            canvas: `${g.canvasSize?.width}x${g.canvasSize?.height}`,
        };
    });
    if (report.rampFrame.ramps === 0) failures.push('no ramp on the fixture to check');
    else if (report.rampFrame.error) failures.push(report.rampFrame.error);
    else {
        if (!report.rampFrame.trailOnRamp) failures.push('the skid marks did not land on the ramp');
        const copy = report.rampFrame.trailCopy;
        if (copy.paintedPixels === 0) failures.push('the trail copy under the ramp is empty');
        if (!copy.reuseSameSizeIdentical || !copy.reuseOtherSizeIdentical) failures.push('the reused trail copy differs from a fresh one');
        if (report.rampFrame.canvasesCreatedPerFrame > 0) failures.push(`a frame with a ramp on screen creates ${report.rampFrame.canvasesCreatedPerFrame} canvas(es)`);
    }

    await writeFile(path.join(subdir, 'report.json'), JSON.stringify(report, null, 2));
    const summary = report.loads.map((l) => `${l.label}: ${l.builds} build(s), ${l.loadMs} ms, ${l.memory?.totalMB ?? '?'} MB, lighting ${l.lighting.length} canvas(es) / ${l.glContextsCreated.length} GL ctx / ${l.glContextsStillHeld} held`).join(' | ');
    return failures.length
        ? { pass: false, message: `${failures.join('; ')} || ${summary}` }
        : { pass: true, message: `boot builds=${report.boot.buildsSinceStart} | ${summary}` };
}
