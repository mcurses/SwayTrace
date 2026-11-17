/**
 * E65.4 — Sign in with Apple for the web. A key pair is generated here;
 * Apple's token endpoint is stubbed. Nothing reaches Apple.
 */
import { afterEach, describe, expect, it } from '@jest/globals';
import { generateKeyPairSync, verify, type KeyObject } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { APP_ORIGIN, SECRET, call, setCookies, startAuthHarness, startLogin, type AuthHarness } from '../testing/authHarness';
import { verifyToken } from '../authService';
import {
    APPLE_ISSUER, AppleClientSecret, appleNameFromUserField, checkAppleIdToken, loadAppleConfig, makeAppleClientSecret,
} from '../appleSignIn';

function p256(): { privatePem: string; publicKey: KeyObject } {
    const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    return { privatePem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(), publicKey };
}

const KEY = p256();
const BASE_ENV = {
    NODE_ENV: 'test',
    APPLE_TEAM_ID: 'TEAM123456',
    APPLE_SERVICES_ID: 'example.made.up.signin',
    APPLE_KEY_ID: 'KEY1234567',
};
const CONFIGURED = { ...BASE_ENV, APPLE_PRIVATE_KEY: KEY.privatePem };

const b64 = (o: unknown): string => Buffer.from(JSON.stringify(o)).toString('base64url');
function decodePart(jwt: string, i: number): Record<string, unknown> {
    return JSON.parse(Buffer.from(jwt.split('.')[i], 'base64url').toString('utf8'));
}

/** An id_token as Apple's token endpoint would hand it over (signature not checked; see NOTES). */
function idToken(claims: Record<string, unknown>): string {
    return `${b64({ alg: 'RS256', kid: 'apple-key' })}.${b64(claims)}.c2lnbmF0dXJl`;
}

const NOW_SEC = 1_800_000_000;
function goodClaims(nonce: string, over: Record<string, unknown> = {}): Record<string, unknown> {
    return {
        iss: APPLE_ISSUER, aud: 'example.made.up.signin', iat: NOW_SEC - 5, exp: NOW_SEC + 600,
        sub: '001234.0123456789abcdef0123456789abcdef.0042', nonce, nonce_supported: true,
        email: 'never@stored.example', ...over,
    };
}

let h: AuthHarness | null = null;
afterEach(async () => { await h?.close(); h = null; });

async function providers(base: string): Promise<string[]> {
    return ((await (await call(`${base}/auth/providers`)).json()) as { providers: string[] }).providers;
}

function postReturn(base: string, fields: Record<string, string>, cookie?: string): Promise<globalThis.Response> {
    return call(`${base}/auth/apple/callback`, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded', origin: 'https://appleid.apple.com', ...(cookie ? { cookie } : {}) },
        body: new URLSearchParams(fields).toString(),
    });
}

describe('Apple settings (E65.4)', () => {
    it('is inert unless team id, services id, key id and a key are all set', async () => {
        for (const env of [{ NODE_ENV: 'test' }, BASE_ENV, { ...CONFIGURED, APPLE_KEY_ID: '' }, { ...CONFIGURED, APPLE_TEAM_ID: '' }]) {
            h = await startAuthHarness(env);
            expect(await providers(h.base)).not.toContain('apple');
            expect((await call(`${h.base}/auth/apple`)).status).toBe(503);
            expect((await postReturn(h.base, { state: 'x', code: 'y' })).status).toBe(503);
            await h.close(); h = null;
        }
    });

    it('reads the key from a value (with escaped newlines) or from a file', () => {
        const escaped = KEY.privatePem.replace(/\n/g, '\\n');
        expect(loadAppleConfig({ ...BASE_ENV, APPLE_PRIVATE_KEY: escaped }, () => '').config?.servicesId).toBe('example.made.up.signin');
        const dir = mkdtempSync(join(tmpdir(), 'swaytrace-apple-'));
        try {
            const file = join(dir, 'AuthKey_KEY1234567.p8');
            writeFileSync(file, KEY.privatePem);
            const fromFile = loadAppleConfig({ ...BASE_ENV, APPLE_PRIVATE_KEY_PATH: file }, (f) => readFileSync(f, 'utf8'));
            expect(fromFile.config?.keyId).toBe('KEY1234567');
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it('a bad key, a non-P-256 key or a missing setting leaves Apple off with a warning that never shows the key', () => {
        const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
        const p384 = generateKeyPairSync('ec', { namedCurve: 'secp384r1' }).privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
        const garbage = '-----BEGIN PRIVATE KEY-----\nTUFERS1VUC1OT1QtQS1LRVk=\n-----END PRIVATE KEY-----';
        for (const bad of [rsa, p384, garbage]) {
            const r = loadAppleConfig({ ...BASE_ENV, APPLE_PRIVATE_KEY: bad }, () => '');
            expect(r.config).toBeNull();
            expect(r.warning).toMatch(/Apple sign-in is off/);
            expect(r.warning).not.toContain('PRIVATE KEY');
            expect(r.warning).not.toContain(bad.split('\n')[1].slice(0, 12));
        }
        const unreadable = loadAppleConfig({ ...BASE_ENV, APPLE_PRIVATE_KEY_PATH: '/nonexistent/AuthKey.p8' }, () => { throw new Error('ENOENT'); });
        expect(unreadable.config).toBeNull();
        expect(unreadable.warning).toMatch(/could not be read/);
        const partial = loadAppleConfig({ NODE_ENV: 'test', APPLE_TEAM_ID: 'TEAM123456' }, () => '');
        expect(partial.config).toBeNull();
        expect(partial.warning).toMatch(/APPLE_SERVICES_ID/);
        expect(loadAppleConfig({ NODE_ENV: 'test' }, () => '')).toEqual({ config: null });
    });
});

describe('Apple client secret (E65.4)', () => {
    const cfg = loadAppleConfig(CONFIGURED, () => '').config!;

    it('is an ES256 JWT for Apple, signed with the key, that the public key verifies', () => {
        const { jwt, exp } = makeAppleClientSecret(cfg, NOW_SEC, 1800);
        expect(decodePart(jwt, 0)).toEqual({ alg: 'ES256', kid: 'KEY1234567' });
        expect(decodePart(jwt, 1)).toEqual({
            iss: 'TEAM123456', iat: NOW_SEC, exp: NOW_SEC + 1800, aud: 'https://appleid.apple.com', sub: 'example.made.up.signin',
        });
        expect(exp).toBe(NOW_SEC + 1800);
        const [h64, p64, s64] = jwt.split('.');
        const sig = Buffer.from(s64, 'base64url');
        expect(sig).toHaveLength(64);
        expect(verify('sha256', Buffer.from(`${h64}.${p64}`), { key: KEY.publicKey, dsaEncoding: 'ieee-p1363' }, sig)).toBe(true);
    });

    it('is cached and made again only shortly before it expires', () => {
        let nowMs = NOW_SEC * 1000;
        const secret = new AppleClientSecret(cfg, () => nowMs);
        const first = secret.get();
        nowMs += 20 * 60_000;
        expect(secret.get()).toBe(first);
        nowMs += 6 * 60_000; // inside the last 5 minutes of a 30-minute secret
        expect(secret.get()).not.toBe(first);
    });
});

describe('Apple id_token checks (E65.4)', () => {
    const want = { clientId: 'example.made.up.signin', nonce: 'nonce-abc', nowSec: NOW_SEC };

    it('accepts a token from Apple, for this client, unexpired, with this nonce', () => {
        expect(checkAppleIdToken(idToken(goodClaims('nonce-abc')), want)).toEqual({ sub: '001234.0123456789abcdef0123456789abcdef.0042' });
        expect(checkAppleIdToken(idToken(goodClaims('nonce-abc', { aud: ['other', 'example.made.up.signin'] })), want)).not.toBeNull();
    });

    it.each([
        ['another issuer', { iss: 'https://evil.example' }],
        ['another audience', { aud: 'someone.else' }],
        ['an expired token', { exp: NOW_SEC - 1 }],
        ['a token issued in the future', { iat: NOW_SEC + 600 }],
        ['another nonce', { nonce: 'nonce-other' }],
        ['no nonce', { nonce: undefined }],
        ['no sub', { sub: '' }],
    ])('refuses %s', (_what, over) => {
        expect(checkAppleIdToken(idToken(goodClaims('nonce-abc', over)), want)).toBeNull();
    });

    it('accepts a missing nonce only when Apple says nonces are not supported (Apple\'s documented rule)', () => {
        expect(checkAppleIdToken(idToken(goodClaims('x', { nonce: undefined, nonce_supported: false })), want)).not.toBeNull();
        expect(checkAppleIdToken(idToken(goodClaims('x', { nonce: undefined, nonce_supported: 'true' })), want)).toBeNull();
    });

    it('refuses something that is not a JWT', () => {
        expect(checkAppleIdToken('', want)).toBeNull();
        expect(checkAppleIdToken('a.b', want)).toBeNull();
        expect(checkAppleIdToken('x.!!!.y', want)).toBeNull();
    });
});

describe('Apple name (E65.4)', () => {
    it('takes first and last name from the user field and never the email', () => {
        expect(appleNameFromUserField(JSON.stringify({ name: { firstName: 'Ana', lastName: 'Lima' }, email: 'a@b.example' }))).toBe('Ana Lima');
        expect(appleNameFromUserField(JSON.stringify({ name: { firstName: ' Ana ' } }))).toBe('Ana');
        expect(appleNameFromUserField(JSON.stringify({ email: 'a@b.example' }))).toBe('');
        expect(appleNameFromUserField('not json')).toBe('');
        expect(appleNameFromUserField('')).toBe('');
        expect(appleNameFromUserField(JSON.stringify({ name: { firstName: 'A\u0000\u001fB', lastName: 'x'.repeat(80) } })).length).toBeLessThanOrEqual(32);
    });
});

describe('Apple sign-in round trip (E65.4)', () => {
    async function begin(query = `return=${encodeURIComponent(APP_ORIGIN)}`) {
        h = await startAuthHarness(CONFIGURED);
        h.clock.now = NOW_SEC * 1000;
        const login = await startLogin(h.base, 'apple', query);
        return { ...login, nonce: login.location.searchParams.get('nonce') ?? '' };
    }

    it('sends the browser to Apple asking only for the name, with a form-post return and a nonce', async () => {
        const { location, res, nonce, cookie } = await begin();
        expect(`${location.origin}${location.pathname}`).toBe('https://appleid.apple.com/auth/authorize');
        expect(Object.fromEntries(location.searchParams)).toMatchObject({
            client_id: 'example.made.up.signin', response_type: 'code', response_mode: 'form_post', scope: 'name',
            redirect_uri: `${h!.base}/auth/apple/callback`,
        });
        expect(nonce.length).toBeGreaterThanOrEqual(22);
        expect(cookie).toBe(`swaytrace_login_apple=${nonce}`);
        const line = setCookies(res).find((c) => c.startsWith('swaytrace_login_apple='))!;
        expect(line).toContain('SameSite=None');
        expect(line).toContain('Secure');
        expect(line).toContain('HttpOnly');
        expect(line).toContain('Path=/auth/apple');
        expect(await providers(h!.base)).toContain('apple');
    });

    it('first sign-in: exchanges the code, checks the id_token and takes the name Apple sends', async () => {
        const { state, cookie, nonce } = await begin();
        h!.reply({ body: { access_token: 'made-up-access', id_token: idToken(goodClaims(nonce)), token_type: 'Bearer' } });
        const res = await postReturn(h!.base, {
            state, code: 'made-up-code',
            user: JSON.stringify({ name: { firstName: 'Ana', lastName: 'Lima' }, email: 'never@stored.example' }),
        }, cookie);
        expect(res.status).toBe(303);
        const to = new URL(res.headers.get('location') ?? '');
        expect(to.origin).toBe(APP_ORIGIN);
        const acct = h!.store.get(verifyToken(to.searchParams.get('authToken') ?? '', SECRET) ?? '');
        expect(acct).toMatchObject({ provider: 'apple', providerUserId: '001234.0123456789abcdef0123456789abcdef.0042', displayName: 'Ana Lima', avatarUrl: '' });
        expect(JSON.stringify(acct)).not.toContain('never@stored.example');

        expect(h!.calls[0].url).toBe('https://appleid.apple.com/auth/token');
        const sent = Object.fromEntries(new URLSearchParams(String((h!.calls[0].init as { body: string }).body)));
        expect(sent).toMatchObject({
            client_id: 'example.made.up.signin', code: 'made-up-code', grant_type: 'authorization_code',
            redirect_uri: `${h!.base}/auth/apple/callback`,
        });
        expect(decodePart(sent.client_secret, 1)).toMatchObject({ iss: 'TEAM123456', sub: 'example.made.up.signin' });
    });

    it('a returning account without a name from Apple keeps the name it has', async () => {
        const first = await begin();
        h!.reply({ body: { id_token: idToken(goodClaims(first.nonce)) } });
        await postReturn(h!.base, { state: first.state, code: 'c1', user: JSON.stringify({ name: { firstName: 'Ana' } }) }, first.cookie);
        const again = await startLogin(h!.base, 'apple', 'name=Speedy');
        const nonce2 = again.location.searchParams.get('nonce') ?? '';
        h!.reply({ body: { id_token: idToken(goodClaims(nonce2)) } });
        const res = await postReturn(h!.base, { state: again.state, code: 'c2' }, again.cookie);
        const acct = h!.store.get(verifyToken(new URL(res.headers.get('location') ?? '').searchParams.get('authToken') ?? '', SECRET) ?? '');
        expect(acct?.displayName).toBe('Ana');
    });

    it('a new account without a name from Apple takes the player name from the start link, else a neutral name', async () => {
        const named = await begin('name=Speedy');
        h!.reply({ body: { id_token: idToken(goodClaims(named.nonce, { sub: '000001.aaaa.0001' })) } });
        const r1 = await postReturn(h!.base, { state: named.state, code: 'c1' }, named.cookie);
        const a1 = h!.store.get(verifyToken(new URL(r1.headers.get('location') ?? '').searchParams.get('authToken') ?? '', SECRET) ?? '');
        expect(a1?.displayName).toBe('Speedy');

        const anon = await startLogin(h!.base, 'apple');
        h!.reply({ body: { id_token: idToken(goodClaims(anon.location.searchParams.get('nonce') ?? '', { sub: '000002.bbbb.0002' })) } });
        const r2 = await postReturn(h!.base, { state: anon.state, code: 'c2' }, anon.cookie);
        const a2 = h!.store.get(verifyToken(new URL(r2.headers.get('location') ?? '').searchParams.get('authToken') ?? '', SECRET) ?? '');
        expect(a2?.displayName).toMatch(/^Player [0-9a-f]{4}$/);
    });

    it('refuses the return without the browser cookie, before calling Apple', async () => {
        const { state } = await begin();
        expect((await postReturn(h!.base, { state, code: 'c' })).status).toBe(400);
        expect(h!.calls).toHaveLength(0);
    });

    it('an id_token for another nonce or audience ends in an error, no account', async () => {
        const { state, cookie } = await begin();
        h!.reply({ body: { id_token: idToken(goodClaims('someone-elses-nonce')) } });
        const res = await postReturn(h!.base, { state, code: 'c' }, cookie);
        expect(res.headers.get('location')).toBe(`${APP_ORIGIN}/?authError=exchange-failed`);
    });

    it('a cancelled sign-in comes back with an error and no call to Apple', async () => {
        const { state, cookie } = await begin();
        const res = await postReturn(h!.base, { state, error: 'user_cancelled_authorize' }, cookie);
        expect(res.status).toBe(303);
        expect(res.headers.get('location')).toBe(`${APP_ORIGIN}/?authError=cancelled`);
        expect(h!.calls).toHaveLength(0);
    });

    it('a refused exchange logs nothing secret', async () => {
        const { state, cookie } = await begin();
        h!.reply({ ok: false, status: 400, body: { error: 'invalid_client' } });
        const res = await postReturn(h!.base, { state, code: 'made-up-code' }, cookie);
        expect(res.headers.get('location')).toBe(`${APP_ORIGIN}/?authError=exchange-failed`);
        const again = await startLogin(h!.base, 'apple');
        // Nothing queued: the token call throws inside the route.
        await postReturn(h!.base, { state: again.state, code: 'made-up-code' }, again.cookie);
        const log = JSON.stringify(h!.logged);
        expect(h!.logged.length).toBeGreaterThan(0);
        for (const s of ['made-up-code', again.state, 'BEGIN', KEY.privatePem.split('\n')[1].slice(0, 16)]) expect(log).not.toContain(s);
    });
});
