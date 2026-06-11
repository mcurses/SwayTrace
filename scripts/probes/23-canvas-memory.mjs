/**
 * Probe S43.1/S43.4 — canvas backing-store accounting per fixture.
 *
 * Loads each fixture track, drives a short burst so trail tiles
 * materialize, then captures `dumpCanvasMemory()`. Writes the raw
 * reports to canvas-memory/report.json (the before/after evidence for
 * E43) and asserts structural invariants:
 *   - report exists with totalBytes > 0 and a layerSurface category
 *   - trails: allocatedTiles <= capacityTiles per layer
 *   - every category bytes sum equals totalBytes
 */

import { writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';

const FIXTURES = [
    { id: 'custom_qceju9r0v', label: 'autofig8' },
    { id: 'custom_agmsieqs7', label: 'user-new-track' },
];

export async function run({ page, outDir }) {
    const subdir = path.join(outDir, 'canvas-memory');
    await mkdir(subdir, { recursive: true });

    const reports = {};
    const failures = [];

    for (const fixture of FIXTURES) {
        const report = await page.evaluate(async (args) => {
            const a = window.__SWAYTRACE_AGENT__;
            const g = a.game;
            g.loadTrack(args.id);
            a.enterPlayMode();
            for (let i = 0; i < 10; i++) a.renderOnce();
            // Stamp a short trail near the map center so trail tile
            // canvases materialize (simulateDrive bypasses the emitter
            // throttle and drains stamps via forceRender).
            const cx = g.mapSize.width / 2;
            const cy = g.mapSize.height / 2;
            const drivePath = [];
            for (let i = 0; i < 20; i++) drivePath.push({ x: cx - 200 + i * 20, y: cy, layer: 0 });
            a.simulateDrive(drivePath, { forceRender: true });
            return a.dumpCanvasMemory();
        }, fixture);

        reports[fixture.label] = report;

        if (!report || !(report.totalBytes > 0)) {
            failures.push(`${fixture.label}: empty/zero report`);
            continue;
        }
        const catSum = report.categories.reduce((s, c) => s + c.bytes, 0);
        if (catSum !== report.totalBytes) {
            failures.push(`${fixture.label}: category sum ${catSum} != total ${report.totalBytes}`);
        }
        if (!report.categories.some((c) => c.category === 'layerSurface')) {
            failures.push(`${fixture.label}: no layerSurface category`);
        }
        for (const t of report.trails) {
            if (t.allocatedTiles > t.capacityTiles) {
                failures.push(`${fixture.label}: trails L${t.layer} allocated ${t.allocatedTiles} > capacity ${t.capacityTiles}`);
            }
        }
    }

    await writeFile(path.join(subdir, 'report.json'), JSON.stringify(reports, null, 2));

    const summary = Object.entries(reports)
        .map(([label, r]) => `${label}: ${r?.totalMB ?? '?'} MB total, ` +
            (r?.categories ?? []).map((c) => `${c.category}=${(c.bytes / (1024 * 1024)).toFixed(1)}MB×${c.count}`).join(' '))
        .join(' | ');

    return {
        pass: failures.length === 0,
        message: failures.length ? failures.join('; ') : summary,
    };
}
