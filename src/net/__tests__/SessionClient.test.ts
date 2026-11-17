import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { SessionClient } from '../SessionClient';

describe('SessionClient', () => {
    let fetchMock: jest.Mock<any>;

    beforeEach(() => {
        fetchMock = jest.fn() as jest.Mock<any>;
        (globalThis as any).fetch = fetchMock;
    });

    it('returns null on 404 (fresh session)', async () => {
        fetchMock.mockResolvedValueOnce({
            ok: false, status: 404, json: async () => ({}),
        } as any);
        const c = new SessionClient('', 'abc123de');
        const snap = await c.fetchSnapshot();
        expect(snap).toBeNull();
        expect(fetchMock).toHaveBeenCalledWith('/session/abc123de');
    });

    it('returns the snapshot on 200', async () => {
        const snapshot = {
            id: 'abc123de', trackId: 't1', carType: 'hoonivan',
            name: null, lastPose: null, bestLaps: [], updatedAt: 1000,
        };
        fetchMock.mockResolvedValueOnce({
            ok: true, status: 200, json: async () => snapshot,
        } as any);
        const c = new SessionClient('', 'abc123de');
        const snap = await c.fetchSnapshot();
        expect(snap).toEqual(snapshot);
    });

    it('returns null on network failure', async () => {
        fetchMock.mockRejectedValueOnce(new Error('disconnected'));
        const c = new SessionClient('', 'abc123de');
        const snap = await c.fetchSnapshot();
        expect(snap).toBeNull();
    });

    it('POSTs saveSession with merged URL + body', async () => {
        fetchMock.mockResolvedValueOnce({ ok: true } as any);
        const c = new SessionClient('', 'abc123de');
        await c.saveSession({ trackId: 't1', lastPose: { x: 1, y: 2, angle: 0, layer: 0 } });
        expect(fetchMock).toHaveBeenCalledWith(
            '/session/abc123de',
            expect.objectContaining({
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ trackId: 't1', lastPose: { x: 1, y: 2, angle: 0, layer: 0 } }),
            }),
        );
    });

    it('saveBestLap returns server accepted flag', async () => {
        fetchMock.mockResolvedValueOnce({
            ok: true, json: async () => ({ ok: true, accepted: true }),
        } as any);
        const c = new SessionClient('', 'abc123de');
        const result = await c.saveBestLap({
            trackId: 't1', bestMs: 30000, pathDownsampled: [[1, 1]], ghostFrames: [],
        });
        expect(result?.accepted).toBe(true);
    });

    it('saveBeacon falls back to false when navigator.sendBeacon is missing', () => {
        const c = new SessionClient('', 'abc123de');
        delete (globalThis as any).navigator;
        expect(c.saveBeacon({ trackId: 't1' })).toBe(false);
    });

    it('saveBeacon invokes navigator.sendBeacon with json blob', () => {
        const beacon = jest.fn(() => true);
        (globalThis as any).navigator = { sendBeacon: beacon };
        (globalThis as any).Blob = class { constructor(public parts: any, public opts: any) {} };
        const c = new SessionClient('', 'abc123de');
        const ok = c.saveBeacon({ trackId: 't1' });
        expect(ok).toBe(true);
        expect(beacon).toHaveBeenCalledWith('/session/abc123de', expect.any(Object));
    });

    describe('E60.2 session key', () => {
        it('sends the key on reads and writes made in the session\'s name', async () => {
            fetchMock.mockResolvedValue({ ok: true, status: 200, json: async () => ({}) } as any);
            const c = new SessionClient('', 'abc123de', async () => 'sekret');
            await c.fetchSnapshot();
            expect(fetchMock).toHaveBeenLastCalledWith('/session/abc123de', { headers: { 'x-session-key': 'sekret' } });
            await c.saveSession({ trackId: 't1' });
            expect(fetchMock).toHaveBeenLastCalledWith('/session/abc123de', expect.objectContaining({
                headers: { 'content-type': 'application/json', 'x-session-key': 'sekret' },
            }));
            await c.joinRoom('room1');
            expect(fetchMock).toHaveBeenLastCalledWith('/rooms/room1/join', expect.objectContaining({
                headers: { 'content-type': 'application/json', 'x-session-key': 'sekret' },
            }));
        });

        it('the unload beacon carries the key in its body once the key is known', async () => {
            fetchMock.mockResolvedValue({ ok: true, status: 200, json: async () => ({}) } as any);
            const beacon = jest.fn((_url: string, _blob: any) => true);
            (globalThis as any).navigator = { sendBeacon: beacon };
            (globalThis as any).Blob = class { constructor(public parts: any, public opts: any) {} };
            const c = new SessionClient('', 'abc123de', async () => 'sekret');
            c.saveBeacon({ trackId: 't0' });
            expect(JSON.parse(beacon.mock.calls[0][1].parts[0])).toEqual({ trackId: 't0' });
            await c.saveSession({ trackId: 't1' });
            c.saveBeacon({ trackId: 't2' });
            expect(JSON.parse(beacon.mock.calls[1][1].parts[0])).toEqual({ trackId: 't2', sessionKey: 'sekret' });
        });
    });
});
