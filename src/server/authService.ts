/**
 * E56.1 — pure auth helpers: HMAC-signed tokens, OAuth state, cookie
 * parsing, and provider code-exchange (fetch injected for tests).
 *
 * Credential design (DEVIATION from the epic scaffold's cookie-only
 * plan, documented in STORIES): the dev topology serves the UI on
 * :9000 and the API on :3000 — cross-origin, so an httpOnly cookie
 * alone never reaches the API from the app. The server therefore
 * accepts BOTH:
 *   - `Authorization: Bearer <token>`  (works everywhere; the token is
 *     handed to the app via the OAuth redirect and kept in localStorage
 *     — XSS-readable, an accepted tradeoff for a hobby playtest)
 *   - the `swaytrace_auth` httpOnly cookie (set on the callback; the
 *     browser sends it same-origin in production)
 * Bearer tokens are immune to CSRF; the OAuth flow itself is protected
 * by the signed `state` nonce.
 */

import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export const AUTH_COOKIE_NAME = 'swaytrace_auth';

// --- signing ---

export function hmacSign(value: string, secret: string): string {
    return createHmac('sha256', secret).update(value).digest('base64url');
}

/** `value.signature` — returns null on tamper/malformed. */
export function verifySigned(signed: string, secret: string): string | null {
    const idx = signed.lastIndexOf('.');
    if (idx <= 0) return null;
    const value = signed.slice(0, idx);
    const sig = signed.slice(idx + 1);
    const expected = hmacSign(value, secret);
    const a = Buffer.from(sig);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
    return value;
}

export function signValue(value: string, secret: string): string {
    return `${value}.${hmacSign(value, secret)}`;
}

// --- account tokens ---

export function makeToken(accountId: string, secret: string): string {
    return signValue(accountId, secret);
}

export function verifyToken(token: string, secret: string): string | null {
    return verifySigned(token, secret);
}

// --- OAuth state (CSRF + return origin) ---
//
// E65.2 — the signed `state` names the provider, the time it was issued
// and a random nonce. The same nonce goes into a short-lived HttpOnly
// cookie in the browser that starts the login, and the return route
// accepts the state only together with that cookie. So a state fetched
// by one browser cannot finish a login in another (login CSRF), cannot
// be replayed on another provider's return, and expires.

export const LOGIN_STATE_MAX_AGE_MS = 15 * 60_000;
/** Clock skew tolerated for a state that looks issued in the future. */
const LOGIN_STATE_SKEW_MS = 60_000;
export const LOGIN_COOKIE_PREFIX = 'swaytrace_login_';

export interface LoginState {
    provider: string;
    nonce: string;
    returnOrigin: string;
    issuedAt: number;
    /** Apple only: the player's in-game name, a fallback display name. */
    nameHint?: string;
}

export function issueLoginState(
    fields: { provider: string; returnOrigin: string; issuedAt: number; nameHint?: string },
    secret: string,
): { state: string; nonce: string } {
    const nonce = randomBytes(16).toString('base64url');
    const body: LoginState = { ...fields, nonce };
    if (!fields.nameHint) delete body.nameHint;
    const payload = Buffer.from(JSON.stringify(body)).toString('base64url');
    return { state: signValue(payload, secret), nonce };
}

function sameText(a: string, b: string): boolean {
    const x = Buffer.from(a);
    const y = Buffer.from(b);
    return x.length === y.length && timingSafeEqual(x, y);
}

/** The state if it is genuine, for `provider`, fresh, and matches the browser's nonce cookie. */
export function checkLoginState(
    state: string,
    secret: string,
    expected: { provider: string; now: number; cookieNonce: string | undefined },
): LoginState | null {
    const payload = verifySigned(state, secret);
    if (!payload || !expected.cookieNonce) return null;
    let obj: Partial<Record<keyof LoginState, unknown>>;
    try {
        obj = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    } catch {
        return null;
    }
    if (typeof obj !== 'object' || obj === null) return null;
    const { provider, nonce, returnOrigin, issuedAt, nameHint } = obj;
    if (typeof provider !== 'string' || typeof nonce !== 'string' || typeof returnOrigin !== 'string') return null;
    if (typeof issuedAt !== 'number' || !Number.isFinite(issuedAt)) return null;
    if (provider !== expected.provider) return null;
    const age = expected.now - issuedAt;
    if (age > LOGIN_STATE_MAX_AGE_MS || age < -LOGIN_STATE_SKEW_MS) return null;
    if (!sameText(nonce, expected.cookieNonce)) return null;
    return {
        provider, nonce, returnOrigin, issuedAt,
        ...(typeof nameHint === 'string' && nameHint ? { nameHint } : {}),
    };
}

// --- cookies ---

export function parseCookies(header: string | undefined): Record<string, string> {
    const out: Record<string, string> = {};
    if (!header) return out;
    for (const part of header.split(';')) {
        const idx = part.indexOf('=');
        if (idx < 0) continue;
        const k = part.slice(0, idx).trim();
        const v = part.slice(idx + 1).trim();
        if (k) out[k] = decodeURIComponent(v);
    }
    return out;
}

// --- providers ---

export interface OAuthProviderConfig {
    clientId: string;
    clientSecret: string;
    redirectUri: string;
}

export interface OAuthIdentity {
    providerUserId: string;
    displayName: string;
    avatarUrl: string;
}

export type FetchLike = (url: string, init?: any) => Promise<{ ok: boolean; json(): Promise<any> }>;

export function buildDiscordAuthUrl(cfg: OAuthProviderConfig, state: string): string {
    const q = new URLSearchParams({
        client_id: cfg.clientId,
        redirect_uri: cfg.redirectUri,
        response_type: 'code',
        scope: 'identify',
        state,
    });
    return `https://discord.com/oauth2/authorize?${q.toString()}`;
}

export async function exchangeDiscordCode(
    fetchImpl: FetchLike, cfg: OAuthProviderConfig, code: string,
): Promise<OAuthIdentity | null> {
    const tokenRes = await fetchImpl('https://discord.com/api/oauth2/token', {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
            client_id: cfg.clientId,
            client_secret: cfg.clientSecret,
            grant_type: 'authorization_code',
            code,
            redirect_uri: cfg.redirectUri,
        }).toString(),
    });
    if (!tokenRes.ok) return null;
    const tokenBody = await tokenRes.json();
    if (!tokenBody?.access_token) return null;
    const meRes = await fetchImpl('https://discord.com/api/users/@me', {
        headers: { authorization: `Bearer ${tokenBody.access_token}` },
    });
    if (!meRes.ok) return null;
    const me = await meRes.json();
    if (!me?.id) return null;
    return {
        providerUserId: String(me.id),
        displayName: String(me.global_name || me.username || 'player'),
        avatarUrl: me.avatar ? `https://cdn.discordapp.com/avatars/${me.id}/${me.avatar}.png` : '',
    };
}

export function buildGithubAuthUrl(cfg: OAuthProviderConfig, state: string): string {
    const q = new URLSearchParams({
        client_id: cfg.clientId,
        redirect_uri: cfg.redirectUri,
        scope: 'read:user',
        state,
    });
    return `https://github.com/login/oauth/authorize?${q.toString()}`;
}

export async function exchangeGithubCode(
    fetchImpl: FetchLike, cfg: OAuthProviderConfig, code: string,
): Promise<OAuthIdentity | null> {
    const tokenRes = await fetchImpl('https://github.com/login/oauth/access_token', {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({
            client_id: cfg.clientId,
            client_secret: cfg.clientSecret,
            code,
            redirect_uri: cfg.redirectUri,
        }),
    });
    if (!tokenRes.ok) return null;
    const tokenBody = await tokenRes.json();
    if (!tokenBody?.access_token) return null;
    const meRes = await fetchImpl('https://api.github.com/user', {
        headers: { authorization: `Bearer ${tokenBody.access_token}`, 'user-agent': 'swaytrace' },
    });
    if (!meRes.ok) return null;
    const me = await meRes.json();
    if (!me?.id) return null;
    return {
        providerUserId: String(me.id),
        displayName: String(me.name || me.login || 'player'),
        avatarUrl: String(me.avatar_url || ''),
    };
}

// --- Google (E65.3) ---
// Scope `openid profile` is the smallest that gives a stable id (`sub`),
// a display name and a picture; no email is asked for.

export function buildGoogleAuthUrl(cfg: OAuthProviderConfig, state: string): string {
    const q = new URLSearchParams({
        client_id: cfg.clientId,
        redirect_uri: cfg.redirectUri,
        response_type: 'code',
        scope: 'openid profile',
        state,
    });
    return `https://accounts.google.com/o/oauth2/v2/auth?${q.toString()}`;
}

export async function exchangeGoogleCode(
    fetchImpl: FetchLike, cfg: OAuthProviderConfig, code: string,
): Promise<OAuthIdentity | null> {
    const tokenRes = await fetchImpl('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
        body: new URLSearchParams({
            client_id: cfg.clientId,
            client_secret: cfg.clientSecret,
            code,
            grant_type: 'authorization_code',
            redirect_uri: cfg.redirectUri,
        }).toString(),
    });
    if (!tokenRes.ok) return null;
    const tokenBody: unknown = await tokenRes.json();
    const accessToken = stringField(tokenBody, 'access_token');
    if (!accessToken) return null;
    const meRes = await fetchImpl('https://openidconnect.googleapis.com/v1/userinfo', {
        headers: { authorization: `Bearer ${accessToken}` },
    });
    if (!meRes.ok) return null;
    const me: unknown = await meRes.json();
    const sub = stringField(me, 'sub');
    if (!sub) return null;
    return {
        providerUserId: sub,
        displayName: stringField(me, 'name') || 'player',
        avatarUrl: stringField(me, 'picture'),
    };
}

/** A string property of a parsed JSON reply, or '' when absent or not a string. */
export function stringField(obj: unknown, key: string): string {
    if (typeof obj !== 'object' || obj === null) return '';
    const v: unknown = (obj as Record<string, unknown>)[key];
    return typeof v === 'string' ? v : '';
}
