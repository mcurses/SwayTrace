import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { RoomTrackFollower, ROOM_TRACK_MAX_ATTEMPTS, ROOM_TRACK_RETRY_MS } from '../RoomTrackFollower';

describe('RoomTrackFollower', () => {
    let current: string;
    let roomTrack: string | null;
    let available: boolean[];
    let notices: string[];
    let loaded: string[];
    let waits: number[];
    let onWait: () => void;
    let follower: RoomTrackFollower;

    beforeEach(() => {
        current = 'home';
        roomTrack = 'shared_x';
        available = [];
        notices = [];
        loaded = [];
        waits = [];
        onWait = () => {};
        follower = new RoomTrackFollower({
            ensureAvailable: jest.fn(async () => available.shift() ?? false),
            currentTrack: () => current,
            roomTrack: () => roomTrack,
            load: (id) => { loaded.push(id); current = id; },
            notify: (text) => { notices.push(text); },
            wait: async (ms) => { waits.push(ms); onWait(); },
        });
    });

    it('loads an available track without any notice', async () => {
        available = [true];
        expect(await follower.follow('shared_x')).toBe('loaded');
        expect(loaded).toEqual(['shared_x']);
        expect(notices).toEqual([]);
    });

    it('does nothing when the player is already on the track', async () => {
        current = 'shared_x';
        expect(await follower.follow('shared_x')).toBe('already-there');
        expect(loaded).toEqual([]);
    });

    it('tells the player once when the track cannot be fetched, retries, and confirms when it loads', async () => {
        available = [false, false, true];
        expect(await follower.follow('shared_x')).toBe('loaded');
        expect(loaded).toEqual(['shared_x']);
        expect(waits).toEqual([ROOM_TRACK_RETRY_MS, ROOM_TRACK_RETRY_MS]);
        expect(notices).toHaveLength(2);
        expect(notices[0]).toMatch(/couldn't load this room's track/i);
        expect(notices[1]).toMatch(/loaded the room's track/i);
    });

    it('gives up after the last attempt with a final message and never loads', async () => {
        expect(await follower.follow('shared_x')).toBe('failed');
        expect(loaded).toEqual([]);
        expect(waits).toHaveLength(ROOM_TRACK_MAX_ATTEMPTS - 1);
        expect(notices).toHaveLength(2);
        expect(notices[1]).toMatch(/still can't load/i);
    });

    it('stops retrying when the room moves to another track or the player leaves', async () => {
        onWait = () => { roomTrack = null; };
        expect(await follower.follow('shared_x')).toBe('superseded');
        expect(waits).toHaveLength(1);
        expect(notices).toHaveLength(1);
    });

    it('a newer follow replaces an older one that is still retrying', async () => {
        let second: Promise<unknown> | null = null;
        onWait = () => {
            if (second) return;
            roomTrack = 'shared_y';
            available = [true];
            second = follower.follow('shared_y');
        };
        expect(await follower.follow('shared_x')).toBe('superseded');
        await second;
        expect(loaded).toEqual(['shared_y']);
    });

    it('cancel stops a retry in progress', async () => {
        onWait = () => follower.cancel();
        expect(await follower.follow('shared_x')).toBe('superseded');
        expect(loaded).toEqual([]);
    });
});
