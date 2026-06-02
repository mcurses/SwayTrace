/**
 * Per-frame phase timings, flushed to liveDebug as ~4 Hz averages so
 * we can see which composite block dominates without spamming the log.
 * Extracted from WorldRenderer in E35.3.
 *
 * Owner: WorldRenderer holds an instance and calls `record(phases)`
 * once per frame when `liveDebug.enabled()` is true; the profiler
 * auto-flushes its summary every ~250 ms.
 */
import { liveDebug } from '../../debug/LiveDebugStream';

export interface PerfFramePhases {
    bg: number;
    trailDrain: number;
    composite: number;
    decorParticles: number;
    cars: number;
    decorAbove: number;
    total: number;
}

const FLUSH_INTERVAL_MS = 250;

export class PerfProfiler {
    private frames: PerfFramePhases[] = [];
    private lastFlushMs = 0;

    record(phases: PerfFramePhases, nowMs: number): void {
        this.frames.push(phases);
        if (nowMs - this.lastFlushMs >= FLUSH_INTERVAL_MS) {
            this.flush(nowMs);
        }
    }

    private flush(nowMs: number): void {
        if (this.frames.length === 0) {
            this.lastFlushMs = nowMs;
            return;
        }
        const sums: PerfFramePhases = {
            bg: 0, trailDrain: 0, composite: 0,
            decorParticles: 0, cars: 0, decorAbove: 0, total: 0,
        };
        const maxes: PerfFramePhases = { ...sums };
        for (const f of this.frames) {
            for (const k of Object.keys(sums) as (keyof PerfFramePhases)[]) {
                sums[k] += f[k];
                if (f[k] > maxes[k]) maxes[k] = f[k];
            }
        }
        const n = this.frames.length;
        const avg: Record<string, number> = {};
        const max: Record<string, number> = {};
        for (const k of Object.keys(sums) as (keyof PerfFramePhases)[]) {
            avg[k] = +(sums[k] / n).toFixed(2);
            max[k] = +maxes[k].toFixed(2);
        }
        liveDebug.emit({
            t: nowMs,
            kind: 'perfFrame',
            frames: n,
            avgMs: avg,
            maxMs: max,
        });
        this.frames.length = 0;
        this.lastFlushMs = nowMs;
    }
}
