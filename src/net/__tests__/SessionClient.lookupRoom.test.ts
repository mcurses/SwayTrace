import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { SessionClient } from '../SessionClient';

function respond(status: number, body: unknown = {}) {
    (globalThis as any).fetch = jest.fn(async () => ({ ok: status >= 200 && status < 300, status, json: async () => body }));
}

describe('SessionClient.lookupRoom', () => {
    const original = (globalThis as any).fetch;
    afterEach(() => { (globalThis as any).fetch = original; jest.restoreAllMocks(); });

    const client = () => Object.assign(Object.create(SessionClient.prototype), { baseUrl: 'http://x' }) as SessionClient;

    it('reports a 404 as gone', async () => {
        respond(404);
        expect(await client().lookupRoom('r1')).toEqual({ status: 'gone' });
    });

    it.each([429, 500, 502])('reports HTTP %i as unreachable, not gone', async (status) => {
        respond(status);
        expect(await client().lookupRoom('r1')).toEqual({ status: 'unreachable' });
    });

    it('reports a failed request as unreachable', async () => {
        jest.spyOn(console, 'warn').mockImplementation(() => {});
        (globalThis as any).fetch = jest.fn(async () => { throw new Error('offline'); });
        expect(await client().lookupRoom('r1')).toEqual({ status: 'unreachable' });
    });

    it('returns the room on success', async () => {
        respond(200, { id: 'r1' });
        expect(await client().lookupRoom('r1')).toEqual({ status: 'ok', room: { id: 'r1' } });
    });
});
