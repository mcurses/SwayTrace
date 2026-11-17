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

    await writeFile(path.join(subdir, 'report.json'), JSON.stringify(report, null, 2));
    const summary = report.loads.map((l) => `${l.label}: ${l.builds} build(s), ${l.loadMs} ms, ${l.memory?.totalMB ?? '?'} MB, lighting ${l.lighting.length} canvas(es) / ${l.glContextsCreated.length} GL ctx / ${l.glContextsStillHeld} held`).join(' | ');
    return failures.length
        ? { pass: false, message: `${failures.join('; ')} || ${summary}` }
        : { pass: true, message: `boot builds=${report.boot.buildsSinceStart} | ${summary}` };
}
