/**
 * E52.4 — adaptive remote-interpolation delay.
 *
 * The fixed 100 ms delay (E02) was tuned for the worst case; on a good
 * connection snapshots arrive every ~33 ms and remotes could render
 * ~35 ms behind their freshest data instead of 100. Rule:
 *
 *     delay = clamp(2 × p90(inter-snapshot gap), 60 ms, 200 ms)
 *
 * 2× p90 keeps one gap of headroom past the typical worst gap, so the
 * interpolator almost always has a future snapshot (falling back to
 * capped extrapolation when it doesn't — same as before). Gaps are
 * measured in ARRIVAL time (receiver clock between consecutive
 * snapshots of one sender): sender-clock gaps would be blind to
 * delivery jitter — the sender stamps equidistantly no matter how the
 * network smears delivery — while arrival gaps capture cadence AND
 * jitter in one signal (probe 34 N8 caught exactly this).
 */

export const INTERP_DELAY_DEFAULT_MS = 100;
export const INTERP_DELAY_MIN_MS = 60;
export const INTERP_DELAY_MAX_MS = 200;
const WINDOW_SIZE = 120; // ~4 s of 30 Hz gaps

export class AdaptiveInterpDelay {
    private gaps: number[] = [];
    private next = 0;

    recordGap(gapMs: number): void {
        if (!Number.isFinite(gapMs) || gapMs <= 0) return;
        if (this.gaps.length < WINDOW_SIZE) {
            this.gaps.push(gapMs);
        } else {
            this.gaps[this.next] = gapMs;
            this.next = (this.next + 1) % WINDOW_SIZE;
        }
    }

    currentDelayMs(): number {
        return this.debugSnapshot().delayMs;
    }

    /** Diag/probe view: the measured cadence AND the resulting delay. */
    debugSnapshot(): { gapCount: number; p90GapMs: number | null; delayMs: number } {
        const n = this.gaps.length;
        if (n < 5) return { gapCount: n, p90GapMs: null, delayMs: INTERP_DELAY_DEFAULT_MS };
        const sorted = [...this.gaps].sort((a, b) => a - b);
        const p90 = sorted[Math.max(0, Math.ceil(0.9 * n) - 1)];
        const raw = Math.round(2 * p90);
        const delayMs = Math.min(INTERP_DELAY_MAX_MS, Math.max(INTERP_DELAY_MIN_MS, raw));
        return { gapCount: n, p90GapMs: p90, delayMs };
    }

    reset(): void {
        this.gaps = [];
        this.next = 0;
    }
}
