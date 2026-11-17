import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { failureText } from '../failureReason';
import { SessionClient } from '../SessionClient';
import { listSharedTracksResult } from '../TrackSharingClient';

describe('failureText — a failed multiplayer call says why, in plain words', () => {
    it('names an unreachable server as such', () => {
        expect(failureText('join', { network: true })).toMatch(/can't reach the game server/i);
    });

    it('a missing room', () => {
        expect(failureText('join', { status: 404, reason: 'room not found' }))
            .toBe('That room no longer exists.');
    });

    it('a full room keeps the size the server gave', () => {
        expect(failureText('join', { status: 503, reason: 'room full (8)' }))
            .toBe('That room is full (8 players).');
    });

    it('the server-wide room cap on hosting', () => {
        expect(failureText('host', { status: 503, reason: 'at room cap (50)' }))
            .toMatch(/too many rooms/i);
    });

    it('rate limiting', () => {
        expect(failureText('host', { status: 429, reason: 'too many requests — slow down' }))
            .toMatch(/wait a moment/i);
    });

    it('a lost session', () => {
        expect(failureText('start', { status: 401, reason: 'missing or wrong session key' }))
            .toMatch(/reload the page/i);
    });

    it('starting a race that is already on, or as a guest', () => {
        expect(failureText('start', { status: 409, reason: 'race already racing' }))
            .toBe('A race is already running in this room.');
        expect(failureText('start', { status: 403, reason: 'only the host can start a race' }))
            .toBe('Only the host can start a race.');
    });

    it('falls back to the server reason, then to the status', () => {
        expect(failureText('host', { status: 400, reason: 'name length must be 1..40' }))
            .toBe("Couldn't create the room: name length must be 1..40.");
        expect(failureText('join', { status: 500 })).toBe("Couldn't join the room (server error 500).");
    });
});

describe('SessionClient keeps the reason of the last failed room call', () => {
    const original = (globalThis as { fetch?: unknown }).fetch;
    afterEach(() => { (globalThis as { fetch?: unknown }).fetch = original; });

    function respond(status: number, body: unknown) {
        (globalThis as { fetch?: unknown }).fetch = jest.fn(async () => ({
            ok: status >= 200 && status < 300, status, json: async () => body,
        }));
    }

    it('join: full room', async () => {
        respond(503, { error: 'capacity', reason: 'room full (4)' });
        const c = new SessionClient('http://x', 'sid', async () => 'k');
        expect(await c.joinRoom('abc')).toBeNull();
        expect(c.lastError).toBe('That room is full (4 players).');
    });

    it('join: server unreachable', async () => {
        (globalThis as { fetch?: unknown }).fetch = jest.fn(async () => { throw new TypeError('Failed to fetch'); });
        const c = new SessionClient('http://x', 'sid', async () => 'k');
        expect(await c.joinRoom('abc')).toBeNull();
        expect(c.lastError).toMatch(/can't reach the game server/i);
    });

    it('host and start report too, and a success clears the reason', async () => {
        const c = new SessionClient('http://x', 'sid', async () => 'k');
        respond(429, { reason: 'too many requests — slow down' });
        expect(await c.createRoom({ name: 'r' })).toBeNull();
        expect(c.lastError).toMatch(/wait a moment/i);
        respond(409, { error: 'race-active', reason: 'race already countdown' });
        expect(await c.startRace('abc')).toBeNull();
        expect(c.lastError).toBe('A race is already running in this room.');
        respond(200, { ok: true });
        expect(await c.startRace('abc')).toEqual({ ok: true });
        expect(c.lastError).toBeNull();
    });

    it('the public room list tells "none" from "unreachable"', async () => {
        const c = new SessionClient('http://x', 'sid', async () => 'k');
        (globalThis as { fetch?: unknown }).fetch = jest.fn(async () => { throw new TypeError('Failed to fetch'); });
        expect(await c.listPublicRooms()).toEqual([]);
        expect(c.roomListError).toMatch(/can't reach the game server/i);
        respond(200, { rooms: [] });
        expect(await c.listPublicRooms()).toEqual([]);
        expect(c.roomListError).toBeNull();
    });
});

describe('listSharedTracksResult — the track browser can tell empty from unreachable', () => {
    const original = (globalThis as { fetch?: unknown }).fetch;
    afterEach(() => { (globalThis as { fetch?: unknown }).fetch = original; });

    it('an empty list is ok', async () => {
        (globalThis as { fetch?: unknown }).fetch = jest.fn(async () => ({ ok: true, status: 200, json: async () => [] }));
        expect(await listSharedTracksResult()).toEqual({ ok: true, items: [] });
    });

    it('a network failure is not an empty list', async () => {
        (globalThis as { fetch?: unknown }).fetch = jest.fn(async () => { throw new TypeError('Failed to fetch'); });
        const r = await listSharedTracksResult();
        expect(r.ok).toBe(false);
        expect(r.ok === false && r.message).toMatch(/can't reach the track server/i);
    });

    it('a server error is not an empty list', async () => {
        (globalThis as { fetch?: unknown }).fetch = jest.fn(async () => ({ ok: false, status: 502, json: async () => ({}) }));
        const r = await listSharedTracksResult();
        expect(r.ok).toBe(false);
    });
});
