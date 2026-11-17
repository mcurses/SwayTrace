import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';
import { SessionStore } from '../sessionStore';

describe('SessionStore', () => {
    let store: SessionStore;

    beforeEach(() => {
        store = new SessionStore(':memory:');
    });

    afterEach(() => {
        store.close();
    });

    it('returns null for unknown session', () => {
        expect(store.getSnapshot('nope')).toBeNull();
    });

    it('inserts then reads a session', () => {
        store.upsertSession('s1', { trackId: 't1', carType: 'hoonivan' }, 1000);
        const snap = store.getSnapshot('s1');
        expect(snap).toMatchObject({
            id: 's1',
            trackId: 't1',
            carType: 'hoonivan',
            name: null,
            lastPose: null,
            bestLaps: [],
            updatedAt: 1000,
        });
    });

    it('partial upsert preserves unset fields', () => {
        store.upsertSession('s1', { trackId: 't1', carType: 'hoonivan' }, 1000);
        store.upsertSession('s1', { lastPose: { x: 10, y: 20, angle: 1.5, layer: 2 } }, 2000);
        const snap = store.getSnapshot('s1')!;
        expect(snap.trackId).toBe('t1');
        expect(snap.carType).toBe('hoonivan');
        expect(snap.lastPose).toEqual({ x: 10, y: 20, angle: 1.5, layer: 2 });
        expect(snap.updatedAt).toBe(2000);
    });

    it('accepts a first best lap', () => {
        store.upsertSession('s1', { trackId: 't1' }, 1000);
        const accepted = store.upsertBestLap('s1', {
            trackId: 't1', bestMs: 30000, pathDownsampled: [[1, 2], [3, 4]], ghostFrames: [{ t: 0 }],
        }, 1100);
        expect(accepted).toBe(true);
        const snap = store.getSnapshot('s1')!;
        expect(snap.bestLaps).toHaveLength(1);
        expect(snap.bestLaps[0]).toMatchObject({
            trackId: 't1',
            bestMs: 30000,
            pathDownsampled: [[1, 2], [3, 4]],
        });
    });

    it('rejects a non-improving best lap', () => {
        store.upsertSession('s1', { trackId: 't1' }, 1000);
        store.upsertBestLap('s1', {
            trackId: 't1', bestMs: 30000, pathDownsampled: [], ghostFrames: [],
        }, 1100);
        const acceptedEqual = store.upsertBestLap('s1', {
            trackId: 't1', bestMs: 30000, pathDownsampled: [], ghostFrames: [],
        }, 1200);
        expect(acceptedEqual).toBe(false);
        const acceptedSlower = store.upsertBestLap('s1', {
            trackId: 't1', bestMs: 31000, pathDownsampled: [], ghostFrames: [],
        }, 1300);
        expect(acceptedSlower).toBe(false);
        const snap = store.getSnapshot('s1')!;
        expect(snap.bestLaps[0].bestMs).toBe(30000);
        expect(snap.bestLaps[0].updatedAt).toBe(1100);
    });

    it('accepts a strictly better lap and overwrites the row', () => {
        store.upsertSession('s1', { trackId: 't1' }, 1000);
        store.upsertBestLap('s1', {
            trackId: 't1', bestMs: 30000, pathDownsampled: [[0, 0]], ghostFrames: [],
        }, 1100);
        const accepted = store.upsertBestLap('s1', {
            trackId: 't1', bestMs: 29500, pathDownsampled: [[1, 1]], ghostFrames: [{ t: 5 }],
        }, 1200);
        expect(accepted).toBe(true);
        const snap = store.getSnapshot('s1')!;
        expect(snap.bestLaps[0].bestMs).toBe(29500);
        expect(snap.bestLaps[0].pathDownsampled).toEqual([[1, 1]]);
        expect(snap.bestLaps[0].ghostFrames).toEqual([{ t: 5 }]);
    });

    it('keeps best laps separate per track', () => {
        store.upsertSession('s1', { trackId: 't1' }, 1000);
        store.upsertBestLap('s1', { trackId: 't1', bestMs: 30000, pathDownsampled: [], ghostFrames: [] }, 1100);
        store.upsertBestLap('s1', { trackId: 't2', bestMs: 45000, pathDownsampled: [], ghostFrames: [] }, 1200);
        const snap = store.getSnapshot('s1')!;
        expect(snap.bestLaps.map((l) => l.trackId).sort()).toEqual(['t1', 't2']);
    });

    it('isolates sessions from each other', () => {
        store.upsertSession('a', { trackId: 't1' }, 1000);
        store.upsertSession('b', { trackId: 't2' }, 1000);
        store.upsertBestLap('a', { trackId: 't1', bestMs: 30000, pathDownsampled: [], ghostFrames: [] }, 1100);
        expect(store.getSnapshot('b')!.bestLaps).toEqual([]);
    });

    describe('getNameForSession', () => {
        it('returns empty for unknown session', () => {
            expect(store.getNameForSession('nope')).toBe('');
        });

        it('returns stored name', () => {
            store.upsertSession('alice', { name: 'Alice' }, 1000);
            expect(store.getNameForSession('alice')).toBe('Alice');
        });

        it('returns empty when no name set on session', () => {
            store.upsertSession('anon', { trackId: 't1' }, 1000);
            expect(store.getNameForSession('anon')).toBe('');
        });
    });

    describe('topLapsForTrack', () => {
        beforeEach(() => {
            store.upsertSession('alice', { trackId: 't1', name: 'Alice' }, 1000);
            store.upsertSession('bob', { trackId: 't1', name: 'Bob' }, 1000);
            store.upsertSession('carol', { trackId: 't1', name: 'Carol' }, 1000);
            store.upsertBestLap('alice', { trackId: 't1', bestMs: 31000, pathDownsampled: [], ghostFrames: [] }, 1100);
            store.upsertBestLap('bob',   { trackId: 't1', bestMs: 29500, pathDownsampled: [], ghostFrames: [] }, 1100);
            store.upsertBestLap('carol', { trackId: 't1', bestMs: 30500, pathDownsampled: [], ghostFrames: [] }, 1100);
            store.upsertBestLap('alice', { trackId: 't2', bestMs: 10000, pathDownsampled: [], ghostFrames: [] }, 1100);
        });

        it('returns all entries ordered by bestMs ascending', () => {
            const top = store.topLapsForTrack('t1', 10);
            expect(top.map((r) => r.playerName)).toEqual(['Bob', 'Carol', 'Alice']);
            expect(top.map((r) => r.bestMs)).toEqual([29500, 30500, 31000]);
        });

        it('respects the limit', () => {
            const top = store.topLapsForTrack('t1', 2);
            expect(top).toHaveLength(2);
            expect(top[0].playerName).toBe('Bob');
            expect(top[1].playerName).toBe('Carol');
        });

        it('filters by trackId', () => {
            const t2 = store.topLapsForTrack('t2', 10);
            expect(t2).toHaveLength(1);
            expect(t2[0].playerName).toBe('Alice');
            expect(t2[0].bestMs).toBe(10000);
        });

        it('returns empty for unknown tracks', () => {
            expect(store.topLapsForTrack('nope', 10)).toEqual([]);
        });
    });

    // --- E55.2 — carType on lap records ---

    describe('carType on best laps (E55.2)', () => {
        it('stores carType with a lap and returns it in leaderboards', () => {
            store.upsertSession('s1', { trackId: 't1', name: 'Alice' }, 1000);
            store.upsertBestLap('s1', {
                trackId: 't1', bestMs: 30000, pathDownsampled: [], ghostFrames: [], carType: 'hoonivan',
            }, 1100);
            const top = store.topLapsForTrack('t1', 10);
            expect(top[0]).toMatchObject({ bestMs: 30000, carType: 'hoonivan' });
        });

        it("defaults missing carType to 'unknown' (legacy clients)", () => {
            store.upsertSession('s1', { trackId: 't1' }, 1000);
            store.upsertBestLap('s1', {
                trackId: 't1', bestMs: 30000, pathDownsampled: [], ghostFrames: [],
            } as any, 1100);
            expect(store.topLapsForTrack('t1', 10)[0].carType).toBe('unknown');
        });

        it('filters leaderboards by car', () => {
            store.upsertSession('s1', { name: 'A' }, 1000);
            store.upsertSession('s2', { name: 'B' }, 1000);
            store.upsertBestLap('s1', { trackId: 't1', bestMs: 30000, pathDownsampled: [], ghostFrames: [], carType: 'default' }, 1100);
            store.upsertBestLap('s2', { trackId: 't1', bestMs: 25000, pathDownsampled: [], ghostFrames: [], carType: 'hoonivan' }, 1100);
            const all = store.topLapsForTrack('t1', 10);
            expect(all).toHaveLength(2);
            const onlyDefault = store.topLapsForTrack('t1', 10, 'default');
            expect(onlyDefault).toHaveLength(1);
            expect(onlyDefault[0].carType).toBe('default');
        });

        it('migrates an existing db missing the carType column', () => {
            // Simulate a pre-E55 db: same schema minus carType.
            const fs = require('node:fs');
            const os = require('node:os');
            const path = require('node:path');
            const Database = require('better-sqlite3');
            const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'swaytrace-lapmig-'));
            const file = path.join(dir, 'sessions.db');
            const raw = new Database(file);
            raw.exec(`CREATE TABLE best_laps (
                sessionId TEXT NOT NULL, trackId TEXT NOT NULL, bestMs INTEGER NOT NULL,
                pathJson TEXT NOT NULL, ghostFramesJson TEXT NOT NULL, updatedAt INTEGER NOT NULL,
                PRIMARY KEY (sessionId, trackId));`);
            raw.prepare("INSERT INTO best_laps VALUES ('sOld','t1',31000,'[]','[]',1)").run();
            raw.close();

            const migrated = new SessionStore(file);
            const top = migrated.topLapsForTrack('t1', 10);
            expect(top[0]).toMatchObject({ bestMs: 31000, carType: 'unknown' });
            migrated.close();
            fs.rmSync(dir, { recursive: true, force: true });
        });
    });


    describe('E60.2 session key', () => {
        it('issues a key once and verifies only that key', () => {
            const key = store.claimKey('claim1234', 1000);
            expect(typeof key).toBe('string');
            expect(key!.length).toBeGreaterThanOrEqual(24);
            expect(store.verifyKey('claim1234', key)).toBe(true);
            expect(store.verifyKey('claim1234', key + 'x')).toBe(false);
            expect(store.verifyKey('claim1234', '')).toBe(false);
            expect(store.verifyKey('claim1234', undefined)).toBe(false);
            expect(store.claimKey('claim1234', 2000)).toBeNull();
        });

        it('an id without a key verifies nothing, and a row from before keys can be claimed once', () => {
            expect(store.verifyKey('ghost', 'anything')).toBe(false);
            store.upsertSession('legacy', { name: 'Old' }, 1000);
            expect(store.verifyKey('legacy', 'anything')).toBe(false);
            const key = store.claimKey('legacy', 2000);
            expect(store.verifyKey('legacy', key)).toBe(true);
            expect(store.getNameForSession('legacy')).toBe('Old');
            store.upsertSession('legacy', { name: 'New' }, 3000);
            expect(store.verifyKey('legacy', key)).toBe(true);
        });
    });
});
