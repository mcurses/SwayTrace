/**
 * E65.3 — Google sign-in: authorization-code flow, scope `openid profile`,
 * identity from the userinfo endpoint. Google's replies are stubbed.
 */
import { afterEach, describe, expect, it } from '@jest/globals';
import { APP_ORIGIN, SECRET, call, startAuthHarness, startLogin, type AuthHarness } from '../testing/authHarness';
import { verifyToken } from '../authService';

const CONFIGURED = { NODE_ENV: 'test', GOOGLE_CLIENT_ID: 'made-up.apps.example', GOOGLE_CLIENT_SECRET: 'made-up-google-secret' };

let h: AuthHarness | null = null;
afterEach(async () => { await h?.close(); h = null; });

async function providers(base: string): Promise<string[]> {
    return ((await (await call(`${base}/auth/providers`)).json()) as { providers: string[] }).providers;
}

describe('Google sign-in (E65.3)', () => {
    it('is inert without both settings: 503 on both routes and not listed', async () => {
        for (const env of [{ NODE_ENV: 'test' }, { NODE_ENV: 'test', GOOGLE_CLIENT_ID: 'x' }, { NODE_ENV: 'test', GOOGLE_CLIENT_SECRET: 'y' }]) {
            h = await startAuthHarness(env);
            expect(await providers(h.base)).not.toContain('google');
            expect((await call(`${h.base}/auth/google`)).status).toBe(503);
            expect((await call(`${h.base}/auth/google/callback?state=x&code=y`)).status).toBe(503);
            await h.close(); h = null;
        }
    });

    it('is listed when configured and sends the browser to Google with the smallest scope', async () => {
        h = await startAuthHarness(CONFIGURED);
        expect(await providers(h.base)).toContain('google');
        const { location } = await startLogin(h.base, 'google');
        expect(`${location.origin}${location.pathname}`).toBe('https://accounts.google.com/o/oauth2/v2/auth');
        expect(location.searchParams.get('client_id')).toBe('made-up.apps.example');
        expect(location.searchParams.get('response_type')).toBe('code');
        expect(location.searchParams.get('scope')).toBe('openid profile');
        expect(location.searchParams.get('redirect_uri')).toBe(`${h.base}/auth/google/callback`);
        expect(location.searchParams.get('state')).toBeTruthy();
    });

    it('a returning login creates a google account from sub, name and picture', async () => {
        h = await startAuthHarness(CONFIGURED);
        const { state, cookie } = await startLogin(h.base, 'google');
        h.reply(
            { body: { access_token: 'made-up-access', id_token: 'not-used', token_type: 'Bearer' } },
            { body: { sub: '109876543210987654321', name: 'Ana Lima', picture: 'https://lh3.example/a.png', email: 'never@stored.example' } },
        );
        const res = await call(`${h.base}/auth/google/callback?state=${encodeURIComponent(state)}&code=made-up-code`, { headers: { cookie } });
        expect(res.status).toBe(302);
        const to = new URL(res.headers.get('location') ?? '');
        expect(to.origin).toBe(APP_ORIGIN);
        const token = to.searchParams.get('authToken') ?? '';
        const acct = h.store.get(verifyToken(token, SECRET) ?? '');
        expect(acct).toMatchObject({ provider: 'google', providerUserId: '109876543210987654321', displayName: 'Ana Lima', avatarUrl: 'https://lh3.example/a.png' });
        expect(JSON.stringify(acct)).not.toContain('never@stored.example');

        // The code went to Google's token endpoint with the configured client and the same return address.
        expect(h.calls[0].url).toBe('https://oauth2.googleapis.com/token');
        const sent = new URLSearchParams(String((h.calls[0].init as { body: string }).body));
        expect(Object.fromEntries(sent)).toEqual({
            client_id: 'made-up.apps.example', client_secret: 'made-up-google-secret', code: 'made-up-code',
            grant_type: 'authorization_code', redirect_uri: `${h.base}/auth/google/callback`,
        });
        expect(h.calls[1].url).toBe('https://openidconnect.googleapis.com/v1/userinfo');
        expect(h.calls[1].init).toMatchObject({ headers: { authorization: 'Bearer made-up-access' } });
    });

    it('a failed exchange returns to the app with an error and logs nothing secret', async () => {
        h = await startAuthHarness(CONFIGURED);
        const { state, cookie } = await startLogin(h.base, 'google');
        h.reply({ ok: false, status: 400, body: { error: 'invalid_grant' } });
        const res = await call(`${h.base}/auth/google/callback?state=${encodeURIComponent(state)}&code=made-up-code`, { headers: { cookie } });
        expect(res.headers.get('location')).toBe(`${APP_ORIGIN}/?authError=exchange-failed`);

        const second = await startLogin(h.base, 'google');
        h.reply({ body: { access_token: 'made-up-access' } }, { body: { name: 'no sub here' } });
        const res2 = await call(`${h.base}/auth/google/callback?state=${encodeURIComponent(second.state)}&code=c2`, { headers: { cookie: second.cookie } });
        expect(res2.headers.get('location')).toBe(`${APP_ORIGIN}/?authError=exchange-failed`);

        const third = await startLogin(h.base, 'google');
        h.reply({ body: { access_token: 'made-up-access' } });
        // No second reply queued: the userinfo call throws inside the route.
        const res3 = await call(`${h.base}/auth/google/callback?state=${encodeURIComponent(third.state)}&code=c3`, { headers: { cookie: third.cookie } });
        expect(res3.headers.get('location')).toBe(`${APP_ORIGIN}/?authError=exchange-failed`);
        const log = JSON.stringify(h.logged);
        expect(h.logged.length).toBeGreaterThan(0);
        for (const secret of ['made-up-google-secret', 'made-up-access', 'c3', third.state]) expect(log).not.toContain(secret);
    });
});
