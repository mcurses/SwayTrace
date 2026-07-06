import { beforeEach, describe, expect, it } from '@jest/globals';
import { RoomStore } from '../roomStore';

describe('RoomStore', () => {
    let store: RoomStore;
    const nameMap = new Map<string, string>([
        ['alice', 'Alice'],
        ['bob', 'Bob'],
    ]);

    beforeEach(() => {
        store = new RoomStore((sid) => nameMap.get(sid) ?? '');
    });

    it('creates a room and lists it', () => {
        const created = store.create({ name: 'Cool Lobby', hostSessionId: 'alice', currentTrackId: 't1' });
        expect(created.ok).toBe(true);
        const list = store.listPublic();
        expect(list).toHaveLength(1);
        expect(list[0]).toMatchObject({
            name: 'Cool Lobby',
            hostSessionId: 'alice',
            hostName: 'Alice',
            currentTrackId: 't1',
            participantCount: 1,
        });
    });

    it('rejects empty name', () => {
        const r = store.create({ name: '', hostSessionId: 'alice' });
        expect(r.ok).toBe(false);
    });

    it('rejects > nameMax (60)', () => {
        const r = store.create({ name: 'x'.repeat(61), hostSessionId: 'alice' });
        expect(r.ok).toBe(false);
    });

    it('joins add the participant', () => {
        const created = store.create({ name: 'Room', hostSessionId: 'alice' });
        if (!created.ok) throw new Error('create failed');
        const r = store.join(created.room.id, 'bob');
        expect(r.ok).toBe(true);
        const list = store.listPublic();
        expect(list[0].participantCount).toBe(2);
    });

    it('joining twice is idempotent', () => {
        const created = store.create({ name: 'Room', hostSessionId: 'alice' });
        if (!created.ok) throw new Error('create failed');
        store.join(created.room.id, 'bob');
        store.join(created.room.id, 'bob');
        expect(store.listPublic()[0].participantCount).toBe(2);
    });

    it('caps participants at 16 even when settings ask for the max', () => {
        const created = store.create({ name: 'Big', hostSessionId: 'alice' });
        if (!created.ok) throw new Error('create failed');
        // E54.1 — default maxPlayers is 8; raise to the global cap first.
        store.updateSettings(created.room.id, 'alice', { maxPlayers: 16 });
        for (let i = 0; i < 15; i++) {
            const r = store.join(created.room.id, `p${i}`);
            expect(r.ok).toBe(true);
        }
        const r = store.join(created.room.id, 'overflow');
        expect(r.ok).toBe(false);
        if (r.ok === false) expect(r.code).toBe('capacity');
    });

    it('caps total rooms at 50', () => {
        for (let i = 0; i < 50; i++) {
            const r = store.create({ name: `r${i}`, hostSessionId: `h${i}` });
            expect(r.ok).toBe(true);
        }
        const overflow = store.create({ name: '51', hostSessionId: 'hostX' });
        expect(overflow.ok).toBe(false);
        if (overflow.ok === false) expect(overflow.code).toBe('capacity');
    });

    it('non-host leaving keeps the room', () => {
        const created = store.create({ name: 'Room', hostSessionId: 'alice' });
        if (!created.ok) throw new Error('create failed');
        store.join(created.room.id, 'bob');
        const r = store.leave(created.room.id, 'bob');
        expect(r.ok).toBe(true);
        if (r.ok === true) expect(r.deleted).toBe(false);
        expect(store.get(created.room.id)?.participants.has('bob')).toBe(false);
    });

    // E54.4 — host migration replaces "host leave destroys the room".

    it('host leaving with members present migrates to the longest-present member', () => {
        const created = store.create({ name: 'Room', hostSessionId: 'alice' });
        if (!created.ok) throw new Error('create failed');
        store.join(created.room.id, 'bob');
        store.join(created.room.id, 'cara');
        const r = store.leave(created.room.id, 'alice');
        expect(r.ok).toBe(true);
        if (r.ok === true) {
            expect(r.deleted).toBe(false);
            expect(r.newHostSessionId).toBe('bob'); // first joiner = longest present
        }
        const room = store.get(created.room.id)!;
        expect(room.hostSessionId).toBe('bob');
        expect(room.participants.has('alice')).toBe(false);
    });

    it('the new host has full host powers (setTrack)', () => {
        const created = store.create({ name: 'Room', hostSessionId: 'alice' });
        if (!created.ok) throw new Error('create failed');
        store.join(created.room.id, 'bob');
        store.leave(created.room.id, 'alice');
        expect(store.setTrack(created.room.id, 'bob', 't9').ok).toBe(true);
        expect(store.setTrack(created.room.id, 'alice', 'tX').ok).toBe(false);
    });

    it('the last member leaving destroys the room', () => {
        const created = store.create({ name: 'Room', hostSessionId: 'alice' });
        if (!created.ok) throw new Error('create failed');
        store.join(created.room.id, 'bob');
        store.leave(created.room.id, 'alice'); // migrate to bob
        const r = store.leave(created.room.id, 'bob');
        expect(r.ok).toBe(true);
        if (r.ok === true) expect(r.deleted).toBe(true);
        expect(store.get(created.room.id)).toBeNull();
    });

    it('a solo host leaving destroys the room', () => {
        const created = store.create({ name: 'Room', hostSessionId: 'alice' });
        if (!created.ok) throw new Error('create failed');
        const r = store.leave(created.room.id, 'alice');
        expect(r.ok).toBe(true);
        if (r.ok === true) expect(r.deleted).toBe(true);
        expect(store.get(created.room.id)).toBeNull();
    });

    it('setTrack requires host', () => {
        const created = store.create({ name: 'Room', hostSessionId: 'alice' });
        if (!created.ok) throw new Error('create failed');
        store.join(created.room.id, 'bob');

        const r1 = store.setTrack(created.room.id, 'bob', 't9');
        expect(r1.ok).toBe(false);
        if (r1.ok === false) expect(r1.code).toBe('forbidden');

        const r2 = store.setTrack(created.room.id, 'alice', 't9');
        expect(r2.ok).toBe(true);
        expect(store.get(created.room.id)?.currentTrackId).toBe('t9');
    });

    it('listPublic excludes private rooms', () => {
        store.create({ name: 'pub', hostSessionId: 'alice', isPublic: true });
        store.create({ name: 'priv', hostSessionId: 'bob', isPublic: false });
        const list = store.listPublic();
        expect(list).toHaveLength(1);
        expect(list[0].name).toBe('pub');
    });

    it('get on unknown room returns null', () => {
        expect(store.get('nope')).toBeNull();
    });

    // --- E54.1 — room settings ---

    it('creates rooms with default settings', () => {
        const created = store.create({ name: 'Room', hostSessionId: 'alice' });
        if (!created.ok) throw new Error('create failed');
        expect(created.room.settings).toEqual({
            raceDurationMs: 180_000,
            carPolicy: 'any',
            maxPlayers: 8,
        });
        expect(store.toSummary(created.room).settings).toEqual(created.room.settings);
    });

    it('host can update settings; changes land in the summary', () => {
        const created = store.create({ name: 'Room', hostSessionId: 'alice' });
        if (!created.ok) throw new Error('create failed');
        const r = store.updateSettings(created.room.id, 'alice', {
            raceDurationMs: 60_000,
            carPolicy: 'fixed:hoonivan',
            maxPlayers: 4,
            name: 'Renamed',
            isPublic: false,
        });
        expect(r.ok).toBe(true);
        const room = store.get(created.room.id)!;
        expect(room.settings).toMatchObject({ raceDurationMs: 60_000, carPolicy: 'fixed:hoonivan', maxPlayers: 4 });
        expect(room.name).toBe('Renamed');
        expect(room.isPublic).toBe(false);
    });

    it('non-host settings update is forbidden', () => {
        const created = store.create({ name: 'Room', hostSessionId: 'alice' });
        if (!created.ok) throw new Error('create failed');
        store.join(created.room.id, 'bob');
        const r = store.updateSettings(created.room.id, 'bob', { maxPlayers: 4 });
        expect(r.ok).toBe(false);
        if (r.ok === false) expect(r.code).toBe('forbidden');
    });

    it('rejects invalid settings values with reasons', () => {
        const created = store.create({ name: 'Room', hostSessionId: 'alice' });
        if (!created.ok) throw new Error('create failed');
        const id = created.room.id;
        for (const patch of [
            { raceDurationMs: 5_000 },           // < 10 s floor
            { raceDurationMs: 999_999_999 },     // > 10 min
            { carPolicy: 'sometimes' },          // not any|fixed:<car>
            { carPolicy: 'fixed:' },             // empty car
            { maxPlayers: 1 },                   // < 2
            { maxPlayers: 40 },                  // > 16
            { name: '' },                        // empty
            { name: 'x'.repeat(61) },            // > 60
        ] as any[]) {
            const r = store.updateSettings(id, 'alice', patch);
            expect(r.ok).toBe(false);
            if (r.ok === false) {
                expect(r.code).toBe('invalid-input');
                expect(r.reason.length).toBeGreaterThan(0);
            }
        }
    });

    it('join respects settings.maxPlayers', () => {
        const created = store.create({ name: 'Duo', hostSessionId: 'alice' });
        if (!created.ok) throw new Error('create failed');
        store.updateSettings(created.room.id, 'alice', { maxPlayers: 2 });
        expect(store.join(created.room.id, 'bob').ok).toBe(true);
        const r = store.join(created.room.id, 'cara');
        expect(r.ok).toBe(false);
        if (r.ok === false) expect(r.code).toBe('capacity');
    });

    it('lowering maxPlayers below the current count kicks nobody but blocks joins', () => {
        const created = store.create({ name: 'Trio', hostSessionId: 'alice' });
        if (!created.ok) throw new Error('create failed');
        store.join(created.room.id, 'bob');
        store.join(created.room.id, 'cara');
        const r = store.updateSettings(created.room.id, 'alice', { maxPlayers: 2 });
        expect(r.ok).toBe(true);
        expect(store.get(created.room.id)!.participants.size).toBe(3);
        expect(store.join(created.room.id, 'dave').ok).toBe(false);
    });

    it('join/leave/setTrack on unknown room return not-found', () => {
        const j = store.join('nope', 'alice');
        expect(j.ok).toBe(false);
        if (j.ok === false) expect(j.code).toBe('not-found');

        const l = store.leave('nope', 'alice');
        expect(l.ok).toBe(false);
        if (l.ok === false) expect(l.code).toBe('not-found');

        const s = store.setTrack('nope', 'alice', 't1');
        expect(s.ok).toBe(false);
        if (s.ok === false) expect(s.code).toBe('not-found');
    });
});
