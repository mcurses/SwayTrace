import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { RoomController } from '../RoomController';
import type { RoomLookup, RoomSummary } from '../SessionClient';

const room: RoomSummary = {
    id: 'r1', name: 'Room', hostSessionId: 'host-1', hostName: 'Host',
    currentTrackId: 'trackA', participantCount: 2, createdAt: 1,
} as RoomSummary;

describe('RoomController backstop poll', () => {
    let lookup: RoomLookup;
    let events: { onTrackChanged: jest.Mock; onLeftRoom: jest.Mock; onUpdated: jest.Mock };
    let rc: RoomController;

    beforeEach(async () => {
        lookup = { status: 'ok', room };
        events = { onTrackChanged: jest.fn(), onLeftRoom: jest.fn(), onUpdated: jest.fn() };
        const client = {
            getRoom: jest.fn(async () => room),
            lookupRoom: jest.fn(async () => lookup),
            joinRoom: jest.fn(async () => ({ ok: true })),
            leaveRoom: jest.fn(async () => undefined),
        } as any;
        rc = new RoomController(client, 'me-1', events);
        await rc.join('r1');
        events.onTrackChanged.mockClear();
    });

    afterEach(() => { jest.restoreAllMocks(); });

    const poll = () => (rc as any).pollOnce() as Promise<void>;

    it('keeps the seat when the server cannot be reached or answers with an error', async () => {
        lookup = { status: 'unreachable' };
        await poll();
        expect(rc.room?.id).toBe('r1');
        expect(events.onLeftRoom).not.toHaveBeenCalled();
    });

    it('leaves the room only when the server says it no longer exists', async () => {
        lookup = { status: 'gone' };
        await poll();
        expect(rc.room).toBeNull();
        expect(events.onLeftRoom).toHaveBeenCalledTimes(1);
    });

    it('picks up a track change it missed', async () => {
        lookup = { status: 'ok', room: { ...room, currentTrackId: 'trackB' } };
        await poll();
        expect(events.onTrackChanged).toHaveBeenCalledWith('trackB');
    });

    describe('E60.4 reclaimSeat after a reconnect', () => {
        const client = () => (rc as any).client as { joinRoom: jest.Mock<any>; lookupRoom: jest.Mock<any> };

        it('joins again and takes over what the room looks like now', async () => {
            lookup = { status: 'ok', room: { ...room, hostSessionId: 'me-1', currentTrackId: 'trackB' } as RoomSummary };
            client().joinRoom.mockClear();
            await rc.reclaimSeat();
            expect(client().joinRoom).toHaveBeenCalledWith('r1');
            expect(rc.room?.currentTrackId).toBe('trackB');
            expect(rc.isHost).toBe(true);
            // Promoted to host while away: the host does not follow its own track change.
            expect(events.onTrackChanged).not.toHaveBeenCalled();
            expect(events.onLeftRoom).not.toHaveBeenCalled();
        });

        it('follows a track change made while it was away', async () => {
            lookup = { status: 'ok', room: { ...room, currentTrackId: 'trackB' } as RoomSummary };
            await rc.reclaimSeat();
            expect(events.onTrackChanged).toHaveBeenCalledWith('trackB');
        });

        it('falls back to the private session when the room is gone', async () => {
            client().joinRoom.mockResolvedValueOnce(null);
            lookup = { status: 'gone' };
            await rc.reclaimSeat();
            expect(rc.room).toBeNull();
            expect(events.onLeftRoom).toHaveBeenCalledTimes(1);
        });

        it('falls back when the room still exists but the seat was taken', async () => {
            client().joinRoom.mockResolvedValueOnce(null);
            await rc.reclaimSeat();
            expect(rc.room).toBeNull();
            expect(events.onLeftRoom).toHaveBeenCalledTimes(1);
        });

        it('keeps the seat when the server cannot be reached', async () => {
            client().joinRoom.mockResolvedValueOnce(null);
            lookup = { status: 'unreachable' };
            await rc.reclaimSeat();
            expect(rc.room?.id).toBe('r1');
            expect(events.onLeftRoom).not.toHaveBeenCalled();
        });

        it('does nothing in the private session', async () => {
            await rc.leave();
            client().joinRoom.mockClear();
            await rc.reclaimSeat();
            expect(client().joinRoom).not.toHaveBeenCalled();
        });
    });
});
