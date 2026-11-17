/**
 * E65.2 — a sign-in can only be finished in the browser that started it,
 * for the provider it was started for, and within 15 minutes.
 */
import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';
import { APP_ORIGIN, SECRET, call, setCookies, startAuthHarness, startLogin, type AuthHarness } from '../testing/authHarness';
import { signValue } from '../authService';

const ENV = {
    NODE_ENV: 'test',
    DISCORD_CLIENT_ID: 'discord-client', DISCORD_CLIENT_SECRET: 'discord-secret',
    GITHUB_CLIENT_ID: 'github-client', GITHUB_CLIENT_SECRET: 'github-secret',
};

const discordReplies = [
    { body: { access_token: 'made-up-access' } },
    { body: { id: '111222333444555666', username: 'ana', avatar: null } },
];

let h: AuthHarness;
beforeEach(async () => { h = await startAuthHarness(ENV); });
afterEach(async () => { await h.close(); });

function finish(state: string, cookie?: string): Promise<globalThis.Response> {
    return call(`${h.base}/auth/discord/callback?state=${encodeURIComponent(state)}&code=made-up-code`,
        cookie ? { headers: { cookie } } : {});
}

describe('login state is bound to the starting browser (E65.2)', () => {
    it('starting a login sets a short-lived HttpOnly nonce cookie scoped to the provider', async () => {
        const { res, cookie, state } = await startLogin(h.base, 'discord');
        const line = setCookies(res).find((c) => c.startsWith('swaytrace_login_discord='))!;
        expect(line).toContain('HttpOnly');
        expect(line).toContain('Path=/auth/discord');
        expect(line).toContain('Max-Age=900');
        expect(line).toContain('SameSite=Lax');
        expect(cookie.length).toBeGreaterThan('swaytrace_login_discord='.length + 16);
        expect(state).not.toBe('');
    });

    it('the same browser finishes the login; the nonce cookie is cleared', async () => {
        const { state, cookie } = await startLogin(h.base, 'discord');
        h.reply(...discordReplies);
        const res = await finish(state, cookie);
        expect(res.status).toBe(302);
        expect(res.headers.get('location')).toMatch(new RegExp(`^${APP_ORIGIN}/\\?authToken=`));
        const cookies = setCookies(res);
        expect(cookies.some((c) => c.startsWith('swaytrace_login_discord=;') && c.includes('Max-Age=0'))).toBe(true);
        expect(cookies.some((c) => c.startsWith('swaytrace_auth='))).toBe(true);
    });

    it('a state without the cookie (another browser) is refused before any provider call', async () => {
        const { state } = await startLogin(h.base, 'discord');
        const res = await finish(state);
        expect(res.status).toBe(400);
        expect(h.calls).toHaveLength(0);
    });

    it('a state with another login\'s cookie is refused', async () => {
        const first = await startLogin(h.base, 'discord');
        const second = await startLogin(h.base, 'discord');
        expect((await finish(first.state, second.cookie)).status).toBe(400);
        expect(h.calls).toHaveLength(0);
    });

    it('a state issued for GitHub is refused on the Discord return', async () => {
        const gh = await startLogin(h.base, 'github');
        const cookieValue = gh.cookie.split('=')[1];
        const res = await finish(gh.state, `swaytrace_login_discord=${cookieValue}`);
        expect(res.status).toBe(400);
        expect(h.calls).toHaveLength(0);
    });

    it('a state older than 15 minutes is refused', async () => {
        const { state, cookie } = await startLogin(h.base, 'discord');
        h.clock.now += 15 * 60_000 + 1;
        expect((await finish(state, cookie)).status).toBe(400);
        expect(h.calls).toHaveLength(0);
    });

    it('a tampered state is refused, and so is an old-style state without provider and time', async () => {
        const { state, cookie } = await startLogin(h.base, 'discord');
        expect((await finish(state.slice(0, -2) + 'zz', cookie)).status).toBe(400);
        const nonce = cookie.split('=')[1];
        const oldStyle = signValue(Buffer.from(JSON.stringify({ nonce, returnOrigin: APP_ORIGIN })).toString('base64url'), SECRET);
        expect((await finish(oldStyle, cookie)).status).toBe(400);
        expect(h.calls).toHaveLength(0);
    });
});
