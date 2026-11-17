import { describe, expect, it } from '@jest/globals';
import { PlayerManager } from '../PlayerManager';

/**
 * Regression tests for two review findings (2026-11):
 *  - a new best on lap 2+ stored the PREVIOUS lap's path under the new time
 *  - after a track switch the best lap was seeded from the first track's name
 */

type LapRes = { crossedStart: boolean; lapCompleted: boolean; lastLapMs: number | null };

function managerWithScriptedLaps(script: LapRes[]) {
    const pm = new PlayerManager();
    let i = 0;
    const bestSet: number[] = [];
    (pm as any).localPlayer = { id: 'p1', lapBestMs: null, onLapUpdate: () => undefined };
    (pm as any).lapCounter = {
        getState: () => ({ currentLapStartMs: 0 }),
        update: () => script[i++] ?? { crossedStart: false, lapCompleted: false, lastLapMs: null },
        setBestLap: (ms: number) => { bestSet.push(ms); },
    };
    return { pm, bestSet };
}

const idle: LapRes = { crossedStart: false, lapCompleted: false, lastLapMs: null };
const finish = (ms: number): LapRes => ({ crossedStart: true, lapCompleted: true, lastLapMs: ms });

describe('PlayerManager lap trace', () => {
    it('stores the path of the lap that just finished, not the previous lap', () => {
        // Lap 1 runs along y=0 (30 s), lap 2 along y=100 (20 s, a new best).
        const { pm } = managerWithScriptedLaps([idle, idle, finish(30000), idle, idle, finish(20000)]);
        const step = (x: number, y: number) =>
            pm.updateLapTiming({ x: x - 1, y }, { x, y }, 0, 'trackA');

        step(1, 0); step(2, 0); step(3, 0);       // lap 1
        step(1, 100); step(2, 100); step(3, 100); // lap 2

        expect(pm.getBestFor('trackA', 'p1')).toBe(20000);
        const path = pm.getBestPathFor('trackA', 'p1')!;
        expect(path.length).toBeGreaterThan(0);
        expect(path.every(([, y]) => y === 100)).toBe(true);
    });

    it('seeds the lap counter best from the track being loaded, not Track.name', () => {
        const pm = new PlayerManager();
        (pm as any).localPlayer = { id: 'p1', trackName: 'first' };
        (pm as any).bestLapCache.set('first', { trackId: 'first', bestMs: 11111, pathDownsampled: [], ghostFrames: [], updatedAt: 1 });
        (pm as any).bestLapCache.set('second', { trackId: 'second', bestMs: 22222, pathDownsampled: [], ghostFrames: [], updatedAt: 1 });

        // One Track instance is reused across loads; its .name stays at the first track.
        const staleTrack: any = {
            name: 'first',
            checkpoints: [
                { id: 0, a: { x: 0, y: 0 }, b: { x: 0, y: 10 }, isStart: true },
                { id: 1, a: { x: 50, y: 0 }, b: { x: 50, y: 10 }, isStart: false },
            ],
        };
        pm.onTrackChanged(staleTrack, { trackName: 'second' });

        expect(pm.getLapCounter()!.getState().bestLapMs).toBe(22222);
    });
});
