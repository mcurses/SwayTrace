#!/usr/bin/env node
/**
 * Summarises one live-debug log (logs/live-debug/session-*.jsonl) from a
 * phone run: canvas memory per track load, lighting bake, frame times,
 * bytes sent to the GPU per frame, and every lost / restored GL context.
 *
 *   node scripts/phone-run-summary.mjs            # newest log
 *   node scripts/phone-run-summary.mjs <file>     # a specific log
 */
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

const dir = path.join(process.cwd(), 'logs', 'live-debug');
const file = process.argv[2]
    ?? path.join(dir, readdirSync(dir).filter((f) => f.endsWith('.jsonl')).sort().pop());
const events = readFileSync(file, 'utf8').split('\n').filter(Boolean).flatMap((line) => {
    try { return [JSON.parse(line)]; } catch { return []; }
});
const of = (kind) => events.filter((e) => e.kind === kind);
const mb = (bytes) => `${(bytes / 1048576).toFixed(1)} MB`;
const pct = (sorted, p) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))];

console.log(`log: ${file}`);
console.log(`device: ${of('client-enable')[0]?.userAgent ?? 'unknown'}`);

console.log('\nTrack loads (canvas memory right after the load):');
for (const e of of('canvasMemory')) {
    const parts = (e.categories ?? []).map((c) => `${c.category} ${mb(c.bytes)}`).join(', ');
    const bake = e.lightingBake;
    const bakeText = !bake ? 'no bake report'
        : bake.failure ? `lighting bake FAILED (${bake.failure})`
        : bake.totalMs == null ? 'no lighting on this track'
        : `lighting bake ${bake.totalMs.toFixed(0)} ms in ${bake.passes.length} pass(es)`;
    console.log(`  ${e.track}: ${e.totalMB} MB total (${parts}); ${bakeText}`);
}

const perf = of('perfFrame');
if (perf.length) {
    const avg = perf.map((e) => e.avgMs.total).sort((a, b) => a - b);
    const max = perf.map((e) => e.maxMs.total).sort((a, b) => a - b);
    console.log(`\nDrawing one frame, CPU side (${perf.length} reports, each an average over up to ${Math.max(...perf.map((e) => e.frames))} frames):`);
    console.log(`  typical ${pct(avg, 0.5)} ms, slow reports ${pct(avg, 0.95)} ms, worst single frame ${max[max.length - 1]} ms`);
    console.log('  (16.7 ms is the budget for 60 frames per second)');
}

const comp = of('compositeBreakdown').filter((e) => e.frame?.glUploadBytes);
if (comp.length) {
    console.log(`\nBytes sent to the GPU in one frame (${comp.length} sampled frames):`);
    for (const kind of Object.keys(comp[0].frame.glUploadBytes)) {
        const v = comp.map((e) => e.frame.glUploadBytes[kind] ?? 0).sort((a, b) => a - b);
        if (v[v.length - 1] === 0) continue;
        console.log(`  ${kind}: typical ${mb(pct(v, 0.5))}, worst ${mb(v[v.length - 1])}`);
    }
    const gpuFrames = comp.filter((e) => e.frame.glFrames > 0).length;
    console.log(`  frames drawn through the GPU compositor: ${gpuFrames} of ${comp.length} sampled`);
}

const lost = of('glContextLost'), restored = of('glContextRestored');
console.log(`\nGraphics context taken away by the phone: ${lost.length} time(s), given back ${restored.length} time(s)`);
for (const e of lost) console.log(`  lost at ${(e.t / 1000).toFixed(1)} s (${e.which}), ${e.lossesInWindow} within ten seconds${e.permanent ? ' -> gave up on the GPU compositor' : ''}`);
for (const e of restored) console.log(`  restored at ${(e.t / 1000).toFixed(1)} s, usable: ${e.usable}`);
