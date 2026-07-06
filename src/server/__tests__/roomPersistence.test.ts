import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RoomStore } from '../roomStore';
import { RoomPersistence } from '../roomPersistence';

describe('RoomPersistence (E54.2 — rooms survive restart)', () => {
    let dir: string;

    beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'swaytrace-rooms-')); });
    afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

    function makeStore() {
        const persistence = new RoomPersistence(join(dir, 'rooms.db'));
        return new RoomStore(() => '', persistence);
    }

    it('round-trips a room (members, track, settings) across store instances', () => {
        const a = makeStore();
        const created = a.create({ name: 'Persist Me', hostSessionId: 'alice', currentTrackId: 't1' });
        if (!created.ok) throw new Error('create failed');
        a.join(created.room.id, 'bob');
        a.updateSettings(created.room.id, 'alice', { maxPlayers: 4, carPolicy: 'fixed:speedy' });
        a.setTrack(created.room.id, 'alice', 't2');

        const b = makeStore(); // fresh instance, same db = restart
        const room = b.get(created.room.id);
        expect(room).not.toBeNull();
        expect(room!.name).toBe('Persist Me');
        expect(room!.hostSessionId).toBe('alice');
        expect(room!.currentTrackId).toBe('t2');
        expect(Array.from(room!.participants).sort()).toEqual(['alice', 'bob']);
        expect(room!.settings).toMatchObject({ maxPlayers: 4, carPolicy: 'fixed:speedy' });
    });

    it('deleted rooms stay deleted after restart', () => {
        const a = makeStore();
        const created = a.create({ name: 'Doomed', hostSessionId: 'alice' });
        if (!created.ok) throw new Error('create failed');
        a.leave(created.room.id, 'alice'); // host leave → destroy (pre-migration semantics)

        const b = makeStore();
        expect(b.get(created.room.id)).toBeNull();
    });

    it('a store without persistence still works (in-memory fallback)', () => {
        const store = new RoomStore(() => '');
        const created = store.create({ name: 'Mem', hostSessionId: 'alice' });
        expect(created.ok).toBe(true);
    });
});
