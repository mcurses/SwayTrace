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

    it('caps participants at 16', () => {
        const created = store.create({ name: 'Big', hostSessionId: 'alice' });
        if (!created.ok) throw new Error('create failed');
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

    it('host leaving destroys the room', () => {
        const created = store.create({ name: 'Room', hostSessionId: 'alice' });
        if (!created.ok) throw new Error('create failed');
        store.join(created.room.id, 'bob');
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
