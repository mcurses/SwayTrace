/**
 * E61.4 — solo play has a goal: a prompt before the first lap, and a
 * result (time, difference to the best, best-lap mark) when a lap ends.
 * Pure text logic; the component is `components/LapGoal.tsx`.
 */

export interface LapHud {
    best: number | null;
    last: number | null;
    current: number | null;
}

export interface LapFinished {
    lapMs: number;
    /** Best lap before this one; null when this was the first timed lap. */
    prevBestMs: number | null;
}

export interface LapResultView {
    time: string;
    /** Signed seconds against the previous best, null on a first lap. */
    delta: string | null;
    isBest: boolean;
    headline: string;
}

/** How long a finished lap stays on screen. */
export const LAP_RESULT_MS = 4000;

export function formatLapTime(ms: number): string {
    const whole = Math.max(0, Math.round(ms));
    const minutes = Math.floor(whole / 60000);
    const seconds = Math.floor((whole % 60000) / 1000);
    const millis = whole % 1000;
    return `${minutes}:${String(seconds).padStart(2, '0')}.${String(millis).padStart(3, '0')}`;
}

export function formatDelta(ms: number): string {
    const sign = ms < 0 ? '-' : '+';
    return `${sign}${(Math.abs(ms) / 1000).toFixed(3)}`;
}

/** What to tell a driver who has no lap time on this track yet. */
export function goalPrompt(lap: LapHud): string | null {
    if (lap.best !== null || lap.last !== null) return null;
    if (lap.current === null) return 'Cross the start line to start a lap';
    return 'Lap running: get back to the start line to set a time';
}

export function lapResult(ev: LapFinished): LapResultView {
    const time = formatLapTime(ev.lapMs);
    if (ev.prevBestMs === null) {
        return { time, delta: null, isBest: true, headline: 'First lap time' };
    }
    const diff = ev.lapMs - ev.prevBestMs;
    const isBest = diff < 0;
    return { time, delta: formatDelta(diff), isBest, headline: isBest ? 'New best lap' : 'Lap' };
}
