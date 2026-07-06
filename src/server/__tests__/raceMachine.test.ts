import { describe, expect, it } from '@jest/globals';
import { RaceMachine, COUNTDOWN_MS, RESULTS_MS } from '../raceMachine';

const P1 = { id: 'p1', name: 'Alice' };
const P2 = { id: 'p2', name: 'Bob' };

function startedMachine(nowMs = 1000, durationMs = 180_000) {
    const m = new RaceMachine({ durationMs });
    m.startRace(nowMs, [P1, P2]);
    return m;
}

function lap(playerId: string, lapMs: number, finishServerMs: number, overrides: any = {}) {
    return {
        playerId,
        playerName: playerId === 'p1' ? 'Alice' : 'Bob',
        carType: 'default',
        lapMs,
        finishServerMs,
        ...overrides,
    };
}

describe('RaceMachine (E53.1 — pure race lifecycle)', () => {
    it('starts in lobby with no deadline', () => {
        const m = new RaceMachine({ durationMs: 180_000 });
        const s = m.snapshot();
        expect(s.phase).toBe('lobby');
        expect(s.phaseEndsAtMs).toBeNull();
    });

    it('clamps durationMs to [60s, 10min]', () => {
        expect(new RaceMachine({ durationMs: 5_000 }).snapshot().durationMs).toBe(60_000);
        expect(new RaceMachine({ durationMs: 99_999_999 }).snapshot().durationMs).toBe(600_000);
    });

    it('startRace: lobby → countdown with a deadline; only from lobby', () => {
        const m = startedMachine(1000);
        const s = m.snapshot();
        expect(s.phase).toBe('countdown');
        expect(s.phaseEndsAtMs).toBe(1000 + COUNTDOWN_MS);
        expect(m.startRace(2000, [P1])).toBe(false); // already running
    });

    it('tick advances countdown → racing → results → lobby at the deadlines', () => {
        const m = startedMachine(1000, 60_000);
        m.tick(1000 + COUNTDOWN_MS - 1);
        expect(m.snapshot().phase).toBe('countdown');
        m.tick(1000 + COUNTDOWN_MS);
        expect(m.snapshot().phase).toBe('racing');
        expect(m.snapshot().phaseEndsAtMs).toBe(1000 + COUNTDOWN_MS + 60_000);
        m.tick(1000 + COUNTDOWN_MS + 60_000);
        expect(m.snapshot().phase).toBe('results');
        m.tick(1000 + COUNTDOWN_MS + 60_000 + RESULTS_MS);
        expect(m.snapshot().phase).toBe('lobby');
    });

    it('a huge tick gap cascades through multiple transitions', () => {
        const m = startedMachine(1000, 60_000);
        m.tick(9_999_999);
        expect(m.snapshot().phase).toBe('lobby');
    });

    it('accepts laps while racing and ranks by best lap', () => {
        const m = startedMachine(1000, 60_000);
        const raceStart = 1000 + COUNTDOWN_MS;
        m.tick(raceStart);
        expect(m.recordLapFinish(lap('p1', 32_000, raceStart + 33_000))).toBe(true);
        expect(m.recordLapFinish(lap('p2', 28_000, raceStart + 30_000))).toBe(true);
        expect(m.recordLapFinish(lap('p1', 27_000, raceStart + 59_000))).toBe(true);
        const st = m.snapshot().standings;
        expect(st[0]).toMatchObject({ playerId: 'p1', bestLapMs: 27_000, lapCount: 2 });
        expect(st[1]).toMatchObject({ playerId: 'p2', bestLapMs: 28_000, lapCount: 1 });
    });

    it('rejects laps outside racing (countdown; after deadline)', () => {
        const m = startedMachine(1000, 60_000);
        expect(m.recordLapFinish(lap('p1', 30_000, 2000))).toBe(false); // countdown
        const raceStart = 1000 + COUNTDOWN_MS;
        m.tick(raceStart + 60_000); // results now
        expect(m.recordLapFinish(lap('p1', 30_000, raceStart + 61_000))).toBe(false);
    });

    it('accepts a lap stamped before the deadline even if the phase already flipped', () => {
        const m = startedMachine(1000, 60_000);
        const raceStart = 1000 + COUNTDOWN_MS;
        m.tick(raceStart);
        m.tick(raceStart + 60_000); // → results
        // finish event stamped 500 ms BEFORE time-up, delivered late:
        expect(m.recordLapFinish(lap('p1', 30_000, raceStart + 59_500))).toBe(true);
        expect(m.snapshot().standings[0].bestLapMs).toBe(30_000);
    });

    it('mid-race joiner races immediately and appears in standings', () => {
        const m = startedMachine(1000, 60_000);
        const raceStart = 1000 + COUNTDOWN_MS;
        m.tick(raceStart);
        m.addParticipant({ id: 'p3', name: 'Cara' });
        const st = m.snapshot().standings;
        expect(st.some((e) => e.playerId === 'p3' && e.bestLapMs === null)).toBe(true);
    });

    it('a leaver stays in standings, marked left', () => {
        const m = startedMachine(1000, 60_000);
        const raceStart = 1000 + COUNTDOWN_MS;
        m.tick(raceStart);
        m.recordLapFinish(lap('p2', 28_000, raceStart + 30_000));
        m.removeParticipant('p2');
        const st = m.snapshot().standings;
        const p2 = st.find((e) => e.playerId === 'p2');
        expect(p2).toMatchObject({ left: true, bestLapMs: 28_000 });
    });

    it('players without a lap rank below any player with a lap', () => {
        const m = startedMachine(1000, 60_000);
        const raceStart = 1000 + COUNTDOWN_MS;
        m.tick(raceStart);
        m.recordLapFinish(lap('p2', 45_000, raceStart + 50_000));
        const st = m.snapshot().standings;
        expect(st[0].playerId).toBe('p2');
        expect(st[1].playerId).toBe('p1');
        expect(st[1].bestLapMs).toBeNull();
    });

    it('zero finishers → results phase with all-null standings', () => {
        const m = startedMachine(1000, 60_000);
        m.tick(1000 + COUNTDOWN_MS + 60_000);
        const s = m.snapshot();
        expect(s.phase).toBe('results');
        expect(s.standings.every((e) => e.bestLapMs === null)).toBe(true);
    });

    it('abortRace returns to lobby from any active phase', () => {
        const m = startedMachine(1000, 60_000);
        m.abortRace();
        expect(m.snapshot().phase).toBe('lobby');
    });

    it('a new race clears the previous standings', () => {
        const m = startedMachine(1000, 60_000);
        const raceStart = 1000 + COUNTDOWN_MS;
        m.tick(raceStart);
        m.recordLapFinish(lap('p1', 30_000, raceStart + 30_000));
        m.tick(9_999_999); // back to lobby
        m.startRace(10_000_000, [P1]);
        expect(m.snapshot().standings.find((e) => e.playerId === 'p1')?.bestLapMs).toBeNull();
    });
});
