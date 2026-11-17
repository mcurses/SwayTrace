import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { __resetSessionKeysForTests, ensureSessionKey, peekSessionKey } from '../SessionKey';
import { SESSION_ID_STORAGE_KEY } from '../SessionId';

const ID = 'abc123de';

function answer(status: number, body: unknown = {}) {
    return { ok: status >= 200 && status < 300, status, json: async () => body };
}

describe('SessionKey (E60.2)', () => {
    let store: Record<string, string>;
    let fetchMock: jest.Mock<any>;

    beforeEach(() => {
        __resetSessionKeysForTests();
        store = {};
        (globalThis as any).window = {
            sessionStorage: {
                getItem: (k: string) => store[k] ?? null,
                setItem: (k: string, v: string) => { store[k] = v; },
                removeItem: (k: string) => { delete store[k]; },
            },
        };
        fetchMock = jest.fn() as jest.Mock<any>;
    });

    it('claims a key once, stores it for the reload, and shares one request between callers', async () => {
        fetchMock.mockResolvedValue(answer(200, { ok: true, key: 'k1' }));
        const [a, b] = await Promise.all([
            ensureSessionKey('http://s', ID, fetchMock),
            ensureSessionKey('http://s', ID, fetchMock),
        ]);
        expect([a, b]).toEqual(['k1', 'k1']);
        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(fetchMock).toHaveBeenCalledWith(`http://s/session/${ID}/claim`, { method: 'POST', headers: {} });
        expect(peekSessionKey(ID)).toBe('k1');
        expect(JSON.parse(store['swaytrace.sessionKey'])).toEqual({ id: ID, key: 'k1' });
        await ensureSessionKey('http://s', ID, fetchMock);
        expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('after a reload it confirms the stored key instead of asking for a new one', async () => {
        store['swaytrace.sessionKey'] = JSON.stringify({ id: ID, key: 'stored' });
        fetchMock.mockResolvedValue(answer(200, { ok: true }));
        expect(peekSessionKey(ID)).toBeNull();
        expect(await ensureSessionKey('http://s', ID, fetchMock)).toBe('stored');
        expect(fetchMock).toHaveBeenCalledWith(expect.any(String), { method: 'POST', headers: { 'x-session-key': 'stored' } });
    });

    it('a server that lost its database hands out a new key, which replaces the stored one', async () => {
        store['swaytrace.sessionKey'] = JSON.stringify({ id: ID, key: 'old' });
        fetchMock.mockResolvedValue(answer(200, { ok: true, key: 'new' }));
        expect(await ensureSessionKey('http://s', ID, fetchMock)).toBe('new');
        expect(JSON.parse(store['swaytrace.sessionKey']).key).toBe('new');
    });

    it('a key stored for another session id is ignored', async () => {
        store['swaytrace.sessionKey'] = JSON.stringify({ id: 'someoneelse', key: 'theirs' });
        fetchMock.mockResolvedValue(answer(200, { ok: true, key: 'mine' }));
        expect(await ensureSessionKey('http://s', ID, fetchMock)).toBe('mine');
        expect(fetchMock).toHaveBeenCalledWith(expect.any(String), { method: 'POST', headers: {} });
    });

    it('an unreachable server yields no key and is asked again next time', async () => {
        fetchMock.mockRejectedValueOnce(new Error('offline'));
        expect(await ensureSessionKey('http://s', ID, fetchMock)).toBeNull();
        fetchMock.mockResolvedValueOnce(answer(503));
        expect(await ensureSessionKey('http://s', ID, fetchMock)).toBeNull();
        fetchMock.mockResolvedValueOnce(answer(200, { ok: true, key: 'k2' }));
        expect(await ensureSessionKey('http://s', ID, fetchMock)).toBe('k2');
        expect(fetchMock).toHaveBeenCalledTimes(3);
    });

    it('a refusal right after such a reload does not reload again', async () => {
        const reload = jest.fn();
        (globalThis as any).window.location = { reload };
        store['swaytrace.sessionKey.reloaded'] = '1';
        fetchMock.mockResolvedValue(answer(409));
        expect(await ensureSessionKey('http://s', ID, fetchMock)).toBeNull();
        expect(reload).not.toHaveBeenCalled();
    });

    it('a successful claim clears the reload marker', async () => {
        store['swaytrace.sessionKey.reloaded'] = '1';
        fetchMock.mockResolvedValue(answer(200, { ok: true, key: 'k' }));
        await ensureSessionKey('http://s', ID, fetchMock);
        expect(store['swaytrace.sessionKey.reloaded']).toBeUndefined();
    });

    it('an id that belongs to someone else is dropped and the page reloads once with a fresh one', async () => {
        store[SESSION_ID_STORAGE_KEY] = ID;
        store['swaytrace.sessionKey'] = JSON.stringify({ id: ID, key: 'wrong' });
        fetchMock.mockResolvedValue(answer(409, { error: 'already-claimed' }));
        const reload = jest.fn();
        (globalThis as any).window.location = { reload };
        expect(await ensureSessionKey('http://s', ID, fetchMock)).toBeNull();
        expect(reload).toHaveBeenCalledTimes(1);
        expect(store[SESSION_ID_STORAGE_KEY]).toBeUndefined();
        expect(store['swaytrace.sessionKey']).toBeUndefined();
        expect(await ensureSessionKey('http://s', ID, fetchMock)).toBeNull();
        expect(fetchMock).toHaveBeenCalledTimes(1);
    });
});
