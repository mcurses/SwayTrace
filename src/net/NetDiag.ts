/**
 * E52.1 — small bounded accumulator for perceived remote-render delay
 * (serverNow - sampledTimeMs at remote interpolation time). Probe 34
 * reads the snapshot via AgentFacade.getNetDiag() and asserts the p90
 * stays under budget; the diag overlay can render the same numbers.
 */

export interface DelayStatsSnapshot {
    count: number;
    meanMs: number | null;
    p90Ms: number | null;
    maxMs: number | null;
}

export class DelayStats {
    private samples: number[] = [];
    private next = 0;

    constructor(private readonly windowSize: number = 600) {}

    record(delayMs: number): void {
        if (!Number.isFinite(delayMs) || delayMs < 0) return;
        if (this.samples.length < this.windowSize) {
            this.samples.push(delayMs);
        } else {
            this.samples[this.next] = delayMs;
            this.next = (this.next + 1) % this.windowSize;
        }
    }

    snapshot(): DelayStatsSnapshot {
        const n = this.samples.length;
        if (n === 0) return { count: 0, meanMs: null, p90Ms: null, maxMs: null };
        const sorted = [...this.samples].sort((a, b) => a - b);
        const sum = sorted.reduce((acc, v) => acc + v, 0);
        // Nearest-rank p90: smallest value ≥ 90% of the distribution.
        const rank = Math.max(0, Math.ceil(0.9 * n) - 1);
        return {
            count: n,
            meanMs: sum / n,
            p90Ms: sorted[rank],
            maxMs: sorted[n - 1],
        };
    }

    reset(): void {
        this.samples = [];
        this.next = 0;
    }
}
