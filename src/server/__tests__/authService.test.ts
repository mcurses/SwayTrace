import { describe, expect, it, jest } from '@jest/globals';
import {
    signValue, verifySigned, makeToken, verifyToken,
    issueLoginState, checkLoginState, parseCookies,
    buildDiscordAuthUrl, exchangeDiscordCode, exchangeGithubCode,
} from '../authService';

const SECRET = 'test-secret';

describe('authService (E56.1)', () => {
    it('sign/verify round-trips and rejects tampering', () => {
        const signed = signValue('acct-123', SECRET);
        expect(verifySigned(signed, SECRET)).toBe('acct-123');
        expect(verifySigned(signed.replace('acct', 'evil'), SECRET)).toBeNull();
        expect(verifySigned('nodot', SECRET)).toBeNull();
        expect(verifySigned(signed, 'other-secret')).toBeNull();
    });

    it('tokens are signed account ids', () => {
        const t = makeToken('a1', SECRET);
        expect(verifyToken(t, SECRET)).toBe('a1');
        expect(verifyToken(t + 'x', SECRET)).toBeNull();
    });

    it('OAuth state round-trips provider, origin, time and nonce, and rejects tampering (E65.2)', () => {
        const { state, nonce } = issueLoginState({ provider: 'discord', returnOrigin: 'http://localhost:9000', issuedAt: 1000 }, SECRET);
        const parsed = checkLoginState(state, SECRET, { provider: 'discord', now: 2000, cookieNonce: nonce });
        expect(parsed).toEqual({ provider: 'discord', returnOrigin: 'http://localhost:9000', issuedAt: 1000, nonce });
        expect(nonce.length).toBeGreaterThanOrEqual(22);
        expect(checkLoginState(state.slice(0, -2) + 'zz', SECRET, { provider: 'discord', now: 2000, cookieNonce: nonce })).toBeNull();
        expect(checkLoginState(state, SECRET, { provider: 'github', now: 2000, cookieNonce: nonce })).toBeNull();
        expect(checkLoginState(state, SECRET, { provider: 'discord', now: 2000, cookieNonce: undefined })).toBeNull();
        expect(checkLoginState(state, SECRET, { provider: 'discord', now: 1000 + 15 * 60_000 + 1, cookieNonce: nonce })).toBeNull();
        expect(checkLoginState(state, SECRET, { provider: 'discord', now: 1000 - 61_000, cookieNonce: nonce })).toBeNull();
    });

    it('parseCookies handles the usual shapes', () => {
        expect(parseCookies('a=1; b=two%20words; c=')).toEqual({ a: '1', b: 'two words', c: '' });
        expect(parseCookies(undefined)).toEqual({});
    });

    it('discord auth url carries client id, redirect, and state', () => {
        const url = buildDiscordAuthUrl({ clientId: 'cid', clientSecret: 's', redirectUri: 'http://x/cb' }, 'STATE');
        expect(url).toContain('client_id=cid');
        expect(url).toContain('state=STATE');
        expect(url).toContain(encodeURIComponent('http://x/cb'));
    });

    it('exchangeDiscordCode: happy path via mocked fetch', async () => {
        const fetchImpl = jest.fn(async (url: string) => {
            if (url.includes('/oauth2/token')) {
                return { ok: true, json: async () => ({ access_token: 'tok' }) };
            }
            return { ok: true, json: async () => ({ id: '42', global_name: 'Maxi', avatar: 'abc' }) };
        });
        const id = await exchangeDiscordCode(fetchImpl as any,
            { clientId: 'c', clientSecret: 's', redirectUri: 'r' }, 'code1');
        expect(id).toEqual({
            providerUserId: '42',
            displayName: 'Maxi',
            avatarUrl: 'https://cdn.discordapp.com/avatars/42/abc.png',
        });
    });

    it('exchangeDiscordCode: token failure → null', async () => {
        const fetchImpl = jest.fn(async () => ({ ok: false, json: async () => ({}) }));
        expect(await exchangeDiscordCode(fetchImpl as any,
            { clientId: 'c', clientSecret: 's', redirectUri: 'r' }, 'bad')).toBeNull();
    });

    it('exchangeGithubCode: happy path via mocked fetch', async () => {
        const fetchImpl = jest.fn(async (url: string) => {
            if (url.includes('access_token')) {
                return { ok: true, json: async () => ({ access_token: 'tok' }) };
            }
            return { ok: true, json: async () => ({ id: 7, login: 'maxgh', avatar_url: 'http://a/x.png' }) };
        });
        const id = await exchangeGithubCode(fetchImpl as any,
            { clientId: 'c', clientSecret: 's', redirectUri: 'r' }, 'code1');
        expect(id).toEqual({ providerUserId: '7', displayName: 'maxgh', avatarUrl: 'http://a/x.png' });
    });
});
