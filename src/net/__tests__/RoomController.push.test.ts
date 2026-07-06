import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { RoomController } from '../RoomController';
import type { RoomSummary } from '../SessionClient';

function summary(overrides: Partial<RoomSummary> = {}): RoomSummary {
    return {
        id: 'r1', name: 'Room', hostSessionId: 'host-1', hostName: 'Host',
        currentTrackId: 'trackA', participantCount: 2, createdAt: 1,
        ...overrides,
    };
}

function makeClient(room: RoomSummary | null = summary()) {
    return {
        createRoom: jest.fn(async () => ({ id: 'r1' })),
        getRoom: jest.fn(async () => room),
        joinRoom: jest.fn(async () => ({ ok: true })),
        leaveRoom: jest.fn(async () => ({ ok: true })),
        setRoomTrack: jest.fn(async () => ({ ok: true })),
    } as any;
}

describe('RoomController.applyPushedEvent (E52.3)', () => {
    let events: { onTrackChanged: jest.Mock; onLeftRoom: jest.Mock; onUpdated: jest.Mock };

    beforeEach(() => {
        events = { onTrackChanged: jest.fn(), onLeftRoom: jest.fn(), onUpdated: jest.fn() };
    });

    async function joinedController(client = makeClient()) {
        const rc = new RoomController(client, 'me-1', events);
        await rc.join('r1');
        events.onTrackChanged.mockClear();
        events.onUpdated.mockClear();
        return rc;
    }

    it('track-changed updates the room and fires onTrackChanged for non-hosts', async () => {
        const rc = await joinedController();
        rc.applyPushedEvent({
            kind: 'room-event', type: 'track-changed', roomId: 'r1',
            room: summary({ currentTrackId: 'trackB' }),
        });
        expect(rc.room?.currentTrackId).toBe('trackB');
        expect(events.onTrackChanged).toHaveBeenCalledWith('trackB');
        expect(events.onUpdated).toHaveBeenCalled();
    });

    it('track-changed does NOT fire onTrackChanged for the host (host initiated it)', async () => {
        const client = makeClient();
        const rc = new RoomController(client, 'host-1', events);
        await rc.host('Room');
        events.onTrackChanged.mockClear();
        rc.applyPushedEvent({
            kind: 'room-event', type: 'track-changed', roomId: 'r1',
            room: summary({ currentTrackId: 'trackB' }),
        });
        expect(events.onTrackChanged).not.toHaveBeenCalled();
        expect(rc.room?.currentTrackId).toBe('trackB');
    });

    it('room-closed reverts to temp and fires onLeftRoom', async () => {
        const rc = await joinedController();
        rc.applyPushedEvent({ kind: 'room-event', type: 'room-closed', roomId: 'r1' });
        expect(rc.room).toBeNull();
        expect(rc.currentRoomId).toBe('me-1');
        expect(events.onLeftRoom).toHaveBeenCalled();
    });

    it('ignores events for a different room', async () => {
        const rc = await joinedController();
        rc.applyPushedEvent({
            kind: 'room-event', type: 'track-changed', roomId: 'OTHER',
            room: summary({ id: 'OTHER', currentTrackId: 'trackZ' }),
        });
        expect(rc.room?.currentTrackId).toBe('trackA');
        expect(events.onTrackChanged).not.toHaveBeenCalled();
    });

    it('ignores events while in a temp session', () => {
        const rc = new RoomController(makeClient(), 'me-1', events);
        rc.applyPushedEvent({ kind: 'room-event', type: 'room-closed', roomId: 'r1' });
        expect(events.onLeftRoom).not.toHaveBeenCalled();
    });

    it('member-joined updates the participant count via the fresh summary', async () => {
        const rc = await joinedController();
        rc.applyPushedEvent({
            kind: 'room-event', type: 'member-joined', roomId: 'r1', memberName: 'Newbie',
            room: summary({ participantCount: 3 }),
        });
        expect(rc.room?.participantCount).toBe(3);
        expect(events.onUpdated).toHaveBeenCalled();
    });

    it('host-changed promotes the local member to host (E54.4)', async () => {
        const rc = await joinedController();
        expect(rc.isHost).toBe(false);
        rc.applyPushedEvent({
            kind: 'room-event', type: 'host-changed', roomId: 'r1', memberName: 'me',
            room: summary({ hostSessionId: 'me-1' }),
        });
        expect(rc.isHost).toBe(true);
        // …and a later summary naming someone else demotes again.
        rc.applyPushedEvent({
            kind: 'room-event', type: 'member-joined', roomId: 'r1',
            room: summary({ hostSessionId: 'other-9' }),
        });
        expect(rc.isHost).toBe(false);
    });
});
