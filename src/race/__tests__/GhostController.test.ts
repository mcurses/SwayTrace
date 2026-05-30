import { describe, expect, test, beforeEach } from '@jest/globals';
import { GhostController, GhostControllerDeps } from '../GhostController';

class StubPlayerManager {
    private paths = new Map<string, [number, number][]>();
    private bests = new Map<string, number>();

    setPB(trackName: string, playerId: string, path: [number, number][], ms: number) {
        this.paths.set(`${trackName}|${playerId}`, path);
        this.bests.set(`${trackName}|${playerId}`, ms);
    }

    clearPB(trackName: string, playerId: string) {
        this.paths.delete(`${trackName}|${playerId}`);
        this.bests.delete(`${trackName}|${playerId}`);
    }

    getBestPathFor(trackName: string, playerId: string): [number, number][] | null {
        return this.paths.get(`${trackName}|${playerId}`) ?? null;
    }

    getBestFor(trackName: string, playerId: string): number | null {
        return this.bests.get(`${trackName}|${playerId}`) ?? null;
    }
}

const straightPath: [number, number][] = [
    [0, 0], [100, 0], [200, 0], [300, 0], [400, 0],
];
const totalMs = 4000;

function makeDeps(pm: StubPlayerManager): GhostControllerDeps {
    return {
        playerManager: {
            getBestPathFor: (t, p) => pm.getBestPathFor(t, p),
            getBestFor: (t, p) => pm.getBestFor(t, p),
        },
    };
}

describe('GhostController', () => {
    let pm: StubPlayerManager;
    let gc: GhostController;

    beforeEach(() => {
        pm = new StubPlayerManager();
        gc = new GhostController(makeDeps(pm), 'TrackA', 'P1');
    });

    test('enabled + PB present + mid-lap → returns frame', () => {
        pm.setPB('TrackA', 'P1', straightPath, totalMs);
        gc.setTrack('TrackA');
        const f = gc.sample(2000); // half-way through 4-segment path
        expect(f).not.toBeNull();
        expect(f!.x).toBeCloseTo(200, 1);
    });

    test('enabled + no PB → null', () => {
        gc.setTrack('TrackA');
        expect(gc.sample(1000)).toBeNull();
    });

    test('disabled → null even when PB exists', () => {
        pm.setPB('TrackA', 'P1', straightPath, totalMs);
        gc.setTrack('TrackA');
        gc.setEnabled(false);
        expect(gc.sample(1000)).toBeNull();
    });

    test('enabled + PB + lap-clock > totalMs → null (ghost vanished after finish)', () => {
        pm.setPB('TrackA', 'P1', straightPath, totalMs);
        gc.setTrack('TrackA');
        expect(gc.sample(totalMs + 1)).toBeNull();
    });

    test('lap-clock < 0 → null (no ghost before lap-start)', () => {
        pm.setPB('TrackA', 'P1', straightPath, totalMs);
        gc.setTrack('TrackA');
        expect(gc.sample(-100)).toBeNull();
    });

    test('new PB mid-session → next sample reflects the new path', () => {
        pm.setPB('TrackA', 'P1', straightPath, 4000);
        gc.setTrack('TrackA');
        const before = gc.sample(2000)!;
        expect(before.x).toBeCloseTo(200, 1);

        // New PB: half the time, same path
        pm.setPB('TrackA', 'P1', straightPath, 2000);
        const after = gc.sample(1000)!; // half of new total
        expect(after.x).toBeCloseTo(200, 1);
    });

    test('setTrack switches the PB lookup key', () => {
        pm.setPB('TrackA', 'P1', straightPath, totalMs);
        pm.setPB('TrackB', 'P1', [[0, 0], [50, 0]], 2000);
        gc.setTrack('TrackB');
        const f = gc.sample(1000)!;
        expect(f.x).toBeCloseTo(25, 1);
    });

    test('default state is enabled', () => {
        pm.setPB('TrackA', 'P1', straightPath, totalMs);
        gc.setTrack('TrackA');
        // Did not call setEnabled — should still be on
        expect(gc.sample(1000)).not.toBeNull();
    });
});
