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

export interface OAuthState {
    nonce: string;
    returnOrigin: string;
}

export function buildState(returnOrigin: string, secret: string): string {
    const payload = Buffer.from(JSON.stringify({
        nonce: randomBytes(8).toString('hex'),
        returnOrigin,
    })).toString('base64url');
    return signValue(payload, secret);
}

export function verifyState(state: string, secret: string): OAuthState | null {
    const payload = verifySigned(state, secret);
    if (!payload) return null;
    try {
        const obj = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
        if (typeof obj.nonce !== 'string' || typeof obj.returnOrigin !== 'string') return null;
        return obj as OAuthState;
    } catch {
        return null;
    }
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
