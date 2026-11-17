/**
 * S63.9 — the client side of publishing and reporting: what is sent, and
 * what each server answer becomes.
 */
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { publishSharedTrack, reportSharedTrack } from '../TrackSharingClient';
import { fetchMeResult } from '../AuthClient';
import { Serializer } from '../../editor/Serializer';

type FetchMock = jest.Mock<(url: string, init?: RequestInit) => Promise<unknown>>;

function answer(status: number, body: unknown) {
    return { ok: status >= 200 && status < 300, status, json: async () => body };
}

describe('TrackSharingClient (S63.9)', () => {
    let fetchMock: FetchMock;
    const realFetch = globalThis.fetch;

    beforeEach(() => {
        fetchMock = jest.fn() as FetchMock;
        (globalThis as { fetch: unknown }).fetch = fetchMock;
    });
    afterEach(() => {
        (globalThis as { fetch: unknown }).fetch = realFetch;
    });

    describe('publishSharedTrack', () => {
        it('sends previousSharedId so the server updates the earlier upload', async () => {
            fetchMock.mockResolvedValueOnce(answer(200, { id: 'abc12345', url: '/?track=abc12345', status: 'pending' }));
            const bundle = { ...Serializer.createEmptyBundle(), id: 'custom_x', name: 'X' };
            const result = await publishSharedTrack(bundle, { previousSharedId: 'abc12345' });
            expect(result?.id).toBe('abc12345');
            const sent = JSON.parse(String(fetchMock.mock.calls[0][1]?.body)) as { previousSharedId?: string };
            expect(sent.previousSharedId).toBe('abc12345');
        });

        it('keeps the HTTP status of a refusal so a 401 can lead to sign-in', async () => {
            fetchMock.mockResolvedValueOnce(answer(401, { reason: 'sign in (Discord/GitHub) to upload tracks' }));
            const result = await publishSharedTrack({ ...Serializer.createEmptyBundle(), name: 'X' });
            expect(result).toEqual({ id: '', url: '', reason: 'sign in (Discord/GitHub) to upload tracks', httpStatus: 401 });
        });
    });

    describe('reportSharedTrack', () => {
        it('a first report', async () => {
            fetchMock.mockResolvedValueOnce(answer(200, { ok: true, reports: 1, alreadyReported: false, quarantined: false }));
            expect(await reportSharedTrack('abc12345')).toEqual({ kind: 'reported', alreadyReported: false, quarantined: false });
            expect(fetchMock.mock.calls[0][0]).toContain('/tracks/abc12345/report');
            expect(fetchMock.mock.calls[0][1]?.method).toBe('POST');
        });

        it('a repeat report and a quarantine', async () => {
            fetchMock.mockResolvedValueOnce(answer(200, { ok: true, reports: 1, alreadyReported: true, quarantined: false }));
            expect(await reportSharedTrack('abc12345')).toEqual({ kind: 'reported', alreadyReported: true, quarantined: false });
            fetchMock.mockResolvedValueOnce(answer(200, { ok: true, reports: 3, alreadyReported: false, quarantined: true }));
            expect(await reportSharedTrack('abc12345')).toEqual({ kind: 'reported', alreadyReported: false, quarantined: true });
        });

        it('not signed in, own track, gone, other refusal, unreachable', async () => {
            fetchMock.mockResolvedValueOnce(answer(401, { error: 'auth-required', reason: 'sign in to report tracks' }));
            expect(await reportSharedTrack('abc12345')).toEqual({ kind: 'sign-in' });
            fetchMock.mockResolvedValueOnce(answer(400, { error: 'invalid', reason: "you can't report your own track" }));
            expect(await reportSharedTrack('abc12345')).toEqual({ kind: 'own-track' });
            fetchMock.mockResolvedValueOnce(answer(404, { error: 'not found' }));
            expect(await reportSharedTrack('abc12345')).toEqual({ kind: 'gone' });
            fetchMock.mockResolvedValueOnce(answer(429, { reason: 'slow down' }));
            expect(await reportSharedTrack('abc12345')).toEqual({ kind: 'failed', reason: 'slow down' });
            fetchMock.mockRejectedValueOnce(new Error('offline'));
            expect(await reportSharedTrack('abc12345')).toEqual({ kind: 'unreachable' });
        });
    });

    describe('fetchMeResult', () => {
        it('tells "not signed in" apart from "server unreachable"', async () => {
            fetchMock.mockResolvedValueOnce(answer(200, { account: null }));
            expect(await fetchMeResult()).toEqual({ reachable: true, account: null });
            const account = { id: 'a1', provider: 'discord', displayName: 'Ana', avatarUrl: '', admin: false };
            fetchMock.mockResolvedValueOnce(answer(200, { account }));
            expect(await fetchMeResult()).toEqual({ reachable: true, account });
            fetchMock.mockRejectedValueOnce(new Error('offline'));
            expect(await fetchMeResult()).toEqual({ reachable: false, account: null });
        });
    });
});
