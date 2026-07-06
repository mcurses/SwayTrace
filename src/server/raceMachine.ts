/**
 * E53.1 — pure per-room race state machine (Trackmania-style time
 * attack): lobby → countdown → racing(durationMs) → results → lobby.
 *
 * No I/O and no Date.now() — the caller injects the clock via the
 * `nowMs` arguments (server.ts passes perfHooks.now(), the SAME clock
 * that stamps tServerMs, so clients can sync deadlines through the
 * existing ServerTimeSync offset).
 *
 * Tie rule (documented in STORIES): a lap COUNTS iff its server-stamped
 * finish time is ≤ the racing deadline — even if the event is processed
 * after the phase flipped to results (late delivery must not eat a lap
 * driven in time).
 */

export const COUNTDOWN_MS = 5_000;
export const RESULTS_MS = 15_000;
export const RACE_DURATION_MIN_MS = 10_000;
export const RACE_DURATION_MAX_MS = 600_000;
export const RACE_DURATION_DEFAULT_MS = 180_000;

export type RacePhase = 'lobby' | 'countdown' | 'racing' | 'results';

export interface RaceParticipant {
    id: string;
    name: string;
}

export interface RaceLapFinish {
    playerId: string;
    playerName: string;
    carType: string;
    lapMs: number;
    /** Server-stamped receive time (same clock as tick/nowMs). */
    finishServerMs: number;
}

export interface RaceStanding {
    playerId: string;
    playerName: string;
    carType: string;
    bestLapMs: number | null;
    lapCount: number;
    left: boolean;
}

export interface RaceSnapshot {
    phase: RacePhase;
    /** Absolute deadline of the current phase (null in lobby). */
    phaseEndsAtMs: number | null;
    durationMs: number;
    standings: RaceStanding[];
}

interface Entry {
    name: string;
    carType: string;
    bestLapMs: number | null;
    lapCount: number;
    left: boolean;
}

export class RaceMachine {
    private phase: RacePhase = 'lobby';
    private phaseEndsAtMs: number | null = null;
    private racingEndsAtMs: number | null = null;
    private readonly durationMs: number;
    private entries: Map<string, Entry> = new Map();

    constructor(cfg: { durationMs?: number } = {}) {
        const d = cfg.durationMs ?? RACE_DURATION_DEFAULT_MS;
        this.durationMs = Math.min(RACE_DURATION_MAX_MS, Math.max(RACE_DURATION_MIN_MS,
            Number.isFinite(d) ? d : RACE_DURATION_DEFAULT_MS));
    }

    /** Host command. Only valid in lobby. Returns whether it started. */
    startRace(nowMs: number, participants: RaceParticipant[]): boolean {
        if (this.phase !== 'lobby') return false;
        this.entries = new Map();
        for (const p of participants) this.addParticipant(p);
        this.phase = 'countdown';
        this.phaseEndsAtMs = nowMs + COUNTDOWN_MS;
        this.racingEndsAtMs = null;
        return true;
    }

    abortRace(): void {
        this.phase = 'lobby';
        this.phaseEndsAtMs = null;
        this.racingEndsAtMs = null;
    }

    /** Advance phases past any deadlines ≤ nowMs. Returns true if the phase changed. */
    tick(nowMs: number): boolean {
        let changed = false;
        // Cascade: a long gap (server hiccup) may cross several deadlines.
        while (this.phaseEndsAtMs !== null && nowMs >= this.phaseEndsAtMs) {
            if (this.phase === 'countdown') {
                this.phase = 'racing';
                this.racingEndsAtMs = this.phaseEndsAtMs + this.durationMs;
                this.phaseEndsAtMs = this.racingEndsAtMs;
            } else if (this.phase === 'racing') {
                this.phase = 'results';
                this.phaseEndsAtMs = this.phaseEndsAtMs + RESULTS_MS;
            } else if (this.phase === 'results') {
                this.phase = 'lobby';
                this.phaseEndsAtMs = null;
                this.racingEndsAtMs = null;
            } else {
                break;
            }
            changed = true;
        }
        return changed;
    }

    /** Mid-race joiners race immediately; also used to seed the start list. */
    addParticipant(p: RaceParticipant): void {
        if (this.entries.has(p.id)) {
            const e = this.entries.get(p.id)!;
            e.left = false;
            return;
        }
        this.entries.set(p.id, { name: p.name, carType: '', bestLapMs: null, lapCount: 0, left: false });
    }

    /** Leavers keep their result, greyed in the UI. */
    removeParticipant(playerId: string): void {
        const e = this.entries.get(playerId);
        if (e) e.left = true;
    }

    /**
     * Record a lap finish. Counts iff stamped within the racing window
     * (see tie rule above). Returns acceptance.
     */
    recordLapFinish(finish: RaceLapFinish): boolean {
        if (this.racingEndsAtMs === null) return false;
        const raceStartMs = this.racingEndsAtMs - this.durationMs;
        const inWindow = finish.finishServerMs >= raceStartMs
            && finish.finishServerMs <= this.racingEndsAtMs;
        const phaseOk = this.phase === 'racing' || this.phase === 'results';
        if (!inWindow || !phaseOk) return false;

        let e = this.entries.get(finish.playerId);
        if (!e) {
            // Unknown sender (joined between member push and lap) — accept.
            e = { name: finish.playerName, carType: finish.carType, bestLapMs: null, lapCount: 0, left: false };
            this.entries.set(finish.playerId, e);
        }
        e.name = finish.playerName || e.name;
        e.carType = finish.carType || e.carType;
        e.lapCount += 1;
        if (e.bestLapMs === null || finish.lapMs < e.bestLapMs) {
            e.bestLapMs = finish.lapMs;
        }
        return true;
    }

    snapshot(): RaceSnapshot {
        const standings: RaceStanding[] = [];
        for (const [id, e] of this.entries) {
            standings.push({
                playerId: id, playerName: e.name, carType: e.carType,
                bestLapMs: e.bestLapMs, lapCount: e.lapCount, left: e.left,
            });
        }
        standings.sort((a, b) => {
            if (a.bestLapMs === null && b.bestLapMs === null) return 0;
            if (a.bestLapMs === null) return 1;
            if (b.bestLapMs === null) return -1;
            return a.bestLapMs - b.bestLapMs;
        });
        return {
            phase: this.phase,
            phaseEndsAtMs: this.phaseEndsAtMs,
            durationMs: this.durationMs,
            standings,
        };
    }
}
