import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { PlayerManager } from '../PlayerManager';

class FakeLocalStorage implements Storage {
    private map = new Map<string, string>();
    get length(): number { return this.map.size; }
    clear(): void { this.map.clear(); }
    getItem(k: string): string | null { return this.map.has(k) ? this.map.get(k)! : null; }
    key(i: number): string | null { return Array.from(this.map.keys())[i] ?? null; }
    removeItem(k: string): void { this.map.delete(k); }
    setItem(k: string, v: string): void { this.map.set(k, v); }
}

function fakeClient() {
    const saved: any[] = [];
    return {
        client: {
            getSessionId: () => 'sess1',
            fetchSnapshot: jest.fn(),
            saveSession: jest.fn(),
            saveBestLap: jest.fn(async (payload: any) => { saved.push(payload); return { accepted: true }; }),
            saveBeacon: jest.fn(() => true),
        } as any,
        saved,
    };
}

describe('PlayerManager — best-lap cache + server routing', () => {
    let storage: FakeLocalStorage;

    beforeEach(() => {
        storage = new FakeLocalStorage();
        (globalThis as any).window = { localStorage: storage };
    });

    it('seeds the cache from the snapshot', () => {
        const pm = new PlayerManager();
        const { client } = fakeClient();
        pm.attachSessionClient(client, {
            id: 'sess1', trackId: 't1', carType: null, name: null, lastPose: null,
            bestLaps: [{
                trackId: 't1', bestMs: 25000,
                pathDownsampled: [[1, 2], [3, 4]],
                ghostFrames: [], updatedAt: 100,
            }],
            updatedAt: 100,
        });
        expect(pm.getBestFor('t1', 'p1')).toBe(25000);
        expect(pm.getBestPathFor('t1', 'p1')).toEqual([[1, 2], [3, 4]]);
        expect(pm.getBestFor('t2', 'p1')).toBeNull();
    });

    it('does not migrate when cache already populated by snapshot', () => {
        storage.setItem('bestLap_ms__legacy__p1', '99999');
        storage.setItem('bestLap_path__legacy__p1', '[[7,7]]');
        const pm = new PlayerManager();
        const { client, saved } = fakeClient();
        pm.attachSessionClient(client, {
            id: 'sess1', trackId: 't1', carType: null, name: null, lastPose: null,
            bestLaps: [{ trackId: 't1', bestMs: 25000, pathDownsampled: [], ghostFrames: [], updatedAt: 100 }],
            updatedAt: 100,
        });
        expect(saved).toHaveLength(0);
        expect(storage.getItem('swaytrace.migrated.bestLap')).toBe('1');
        // P130 — even when the server already had laps (so no upload),
        // the redundant legacy keys are pruned to reclaim space.
        expect(storage.getItem('bestLap_ms__legacy__p1')).toBeNull();
        expect(storage.getItem('bestLap_path__legacy__p1')).toBeNull();
        expect(storage.getItem('swaytrace.cleaned.legacyBestLaps')).toBe('1');
    });

    it('migrates legacy localStorage best laps on first bootstrap, then prunes them', () => {
        storage.setItem('bestLap_ms__legacyTrack__p1', '42000');
        storage.setItem('bestLap_path__legacyTrack__p1', '[[10,20],[30,40]]');
        storage.setItem('bestLap_ms__anotherTrack__p1', '55000');
        const pm = new PlayerManager();
        const { client, saved } = fakeClient();
        pm.attachSessionClient(client, null);
        expect(saved).toHaveLength(2);
        const byTrack = new Map(saved.map((s) => [s.trackId, s]));
        expect(byTrack.get('legacyTrack')?.bestMs).toBe(42000);
        expect(byTrack.get('legacyTrack')?.pathDownsampled).toEqual([[10, 20], [30, 40]]);
        expect(byTrack.get('anotherTrack')?.bestMs).toBe(55000);
        expect(storage.getItem('swaytrace.migrated.bestLap')).toBe('1');
        // P130 — the legacy keys are deleted once uploaded.
        expect(storage.getItem('bestLap_ms__legacyTrack__p1')).toBeNull();
        expect(storage.getItem('bestLap_path__legacyTrack__p1')).toBeNull();
        expect(storage.getItem('bestLap_ms__anotherTrack__p1')).toBeNull();
        // Subsequent bootstrap does NOT re-upload (and nothing left to prune).
        const pm2 = new PlayerManager();
        const { client: c2, saved: s2 } = fakeClient();
        pm2.attachSessionClient(c2, null);
        expect(s2).toHaveLength(0);
    });

    it('P130 — prunes legacy keys for an already-migrated user WITHOUT re-uploading', () => {
        // Reproduces the reported state: migration flag set in a past
        // session, but the bulky path entries were never deleted (~4MB).
        storage.setItem('swaytrace.migrated.bestLap', '1');
        storage.setItem('bestLap_ms__custom_rgl3retss__p1', '40000');
        storage.setItem('bestLap_path__custom_rgl3retss__p1', '[[1,2],[3,4]]');
        storage.setItem('bestLap_path__custom_rgl3retss__p2', '[[5,6]]'); // many player-sessions
        storage.setItem('lap_best_default', '12345'); // older dead key
        const pm = new PlayerManager();
        const { client, saved } = fakeClient();
        pm.attachSessionClient(client, null);

        expect(saved).toHaveLength(0); // server is authoritative — no re-upload
        expect(storage.getItem('bestLap_ms__custom_rgl3retss__p1')).toBeNull();
        expect(storage.getItem('bestLap_path__custom_rgl3retss__p1')).toBeNull();
        expect(storage.getItem('bestLap_path__custom_rgl3retss__p2')).toBeNull();
        expect(storage.getItem('lap_best_default')).toBeNull();
        expect(storage.getItem('swaytrace.cleaned.legacyBestLaps')).toBe('1');
    });

    it('P130 — cleanup is one-shot: once the clean flag is set it never re-runs', () => {
        storage.setItem('swaytrace.cleaned.legacyBestLaps', '1');
        // A stray legacy key written after cleanup is left alone (the
        // flag short-circuits before scanning — cheap on every bootstrap).
        storage.setItem('bestLap_path__t__p1', '[[1,1]]');
        const pm = new PlayerManager();
        const { client, saved } = fakeClient();
        pm.attachSessionClient(client, null);
        expect(saved).toHaveLength(0);
        expect(storage.getItem('bestLap_path__t__p1')).toBe('[[1,1]]');
    });

    it('POSTs new best laps and updates the cache', () => {
        const pm = new PlayerManager();
        const { client, saved } = fakeClient();
        pm.attachSessionClient(client, null);
        // Drive saveBest through the public surface — exposed only via
        // `updateLapTiming`, but we use the test hook getBestFor +
        // mutate via a private cast for unit isolation.
        (pm as any).saveBest('t1', 'p1', 30000, [[1, 1]]);
        expect(pm.getBestFor('t1', 'p1')).toBe(30000);
        expect(saved).toHaveLength(1);
        expect(saved[0]).toMatchObject({ trackId: 't1', bestMs: 30000, pathDownsampled: [[1, 1]] });
    });
});
