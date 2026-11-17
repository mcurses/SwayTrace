/**
 * E65.1 — the sign-in routes (E56, E60.1) in one module, so a test can
 * mount them on its own Express app with a stubbed `fetch` and a tmp
 * account database. `server.ts` only wires them up.
 *
 * Accounts gate UPLOADS and REPORTS only — anonymous play stays
 * first-class. See authService.ts for the bearer-token + cookie design.
 */

import type { Express, Request, Response } from 'express';
import type { AccountRow, AccountStore } from './accountStore';
import {
    AUTH_COOKIE_NAME, LOGIN_COOKIE_PREFIX, LOGIN_STATE_MAX_AGE_MS, buildDiscordAuthUrl, buildGithubAuthUrl,
    buildGoogleAuthUrl, checkLoginState, exchangeDiscordCode, exchangeGithubCode, exchangeGoogleCode, issueLoginState, makeToken, parseCookies,
    verifyToken, type FetchLike, type LoginState, type OAuthIdentity, type OAuthProviderConfig,
} from './authService';
import { pickReturnOrigin } from './returnOrigin';

export interface AuthEnv {
    [key: string]: string | undefined;
}

export interface AuthRoutesDeps {
    accountStore: AccountStore;
    /** Signs account tokens and login state (E60.6). */
    secret: string;
    /** Usually `process.env`; read once when the routes are registered. */
    env: AuthEnv;
    fetch: FetchLike;
    now: () => number;
    /** Origins a finished login may return to besides the server's own (E60.1). */
    allowedReturnOrigins: readonly string[];
    /** The limited error logger; never handed tokens, codes or secrets. */
    logError: (kind: string, ...args: unknown[]) => void;
}

export interface AuthRoutes {
    /** The signed-in, not-banned account behind a request, if any. */
    resolveAccount(req: Request): AccountRow | null;
    isAdminAccount(acct: AccountRow): boolean;
}

type ProviderCreds = Omit<OAuthProviderConfig, 'redirectUri'>;

function credsFrom(env: AuthEnv, idKey: string, secretKey: string): ProviderCreds | null {
    const clientId = env[idKey];
    const clientSecret = env[secretKey];
    return clientId && clientSecret ? { clientId, clientSecret } : null;
}

/**
 * What an error may put in the log: its kind and message, never the
 * request or response it may carry (tokens, codes and secrets stay out).
 */
export function errorSummary(err: unknown): string {
    if (err instanceof Error) return `${err.name}: ${err.message}`.slice(0, 200);
    return typeof err;
}

function queryString(req: Request, key: string): string {
    const v: unknown = (req.query as Record<string, unknown> | undefined)?.[key];
    return typeof v === 'string' ? v : '';
}

export function registerAuthRoutes(app: Express, deps: AuthRoutesDeps): AuthRoutes {
    const { accountStore, secret, env } = deps;
    const isProd = env.NODE_ENV === 'production';
    const fakeAuthEnabled = env.DEV_FAKE_AUTH === '1' && !isProd;
    // Admin allowlist: provider user ids (Discord snowflakes; fake names in dev).
    const adminProviderIds = (env.ADMIN_DISCORD_IDS || '')
        .split(',').map((s) => s.trim()).filter(Boolean);
    const discord = credsFrom(env, 'DISCORD_CLIENT_ID', 'DISCORD_CLIENT_SECRET');
    const github = credsFrom(env, 'GITHUB_CLIENT_ID', 'GITHUB_CLIENT_SECRET');
    const google = credsFrom(env, 'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET');

    function publicBaseUrl(req: Request): string {
        return env.SWAYTRACE_PUBLIC_URL || `${req.protocol}://${req.get('host')}`;
    }

    function resolveAccount(req: Request): AccountRow | null {
        const authHeader = req.headers?.authorization;
        let token: string | undefined = typeof authHeader === 'string' && authHeader.startsWith('Bearer ')
            ? authHeader.slice('Bearer '.length)
            : undefined;
        if (!token) token = parseCookies(req.headers?.cookie)[AUTH_COOKIE_NAME];
        if (!token) return null;
        const accountId = verifyToken(token, secret);
        if (!accountId) return null;
        const acct = accountStore.get(accountId);
        if (!acct || acct.bannedAt) return null;
        return acct;
    }

    function isAdminAccount(acct: AccountRow): boolean {
        return adminProviderIds.includes(acct.providerUserId);
    }

    function setAuthCookie(res: Response, token: string): void {
        res.append('Set-Cookie',
            `${AUTH_COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax${isProd ? '; Secure' : ''}; Max-Age=2592000`);
    }

    // E60.1 — a finished login only ever returns to this server's own
    // origin or an allowlisted one. The token travels with that
    // redirect, so an arbitrary `?return=` must not be honoured.
    function returnOriginFor(req: Request): string {
        return pickReturnOrigin(queryString(req, 'return'), publicBaseUrl(req), deps.allowedReturnOrigins);
    }

    /**
     * E65.2 — the nonce cookie of a login in progress. Lax for providers
     * that come back with a top-level GET; a provider that comes back with
     * a cross-site POST (Apple) needs SameSite=None, which browsers only
     * accept together with Secure.
     */
    function loginCookie(provider: string, value: string, maxAgeSec: number, crossSitePost: boolean): string {
        const site = crossSitePost ? 'SameSite=None; Secure' : `SameSite=Lax${isProd ? '; Secure' : ''}`;
        return `${LOGIN_COOKIE_PREFIX}${provider}=${value}; Path=/auth/${provider}; HttpOnly; ${site}; Max-Age=${maxAgeSec}`;
    }

    /** Starts a login: signed state for the provider's URL, nonce cookie for this browser. */
    function beginLogin(req: Request, res: Response, provider: string, opts: { crossSitePost?: boolean; nameHint?: string } = {}): { state: string; nonce: string } {
        const issued = issueLoginState({
            provider, returnOrigin: returnOriginFor(req), issuedAt: deps.now(),
            ...(opts.nameHint ? { nameHint: opts.nameHint } : {}),
        }, secret);
        res.append('Set-Cookie', loginCookie(provider, issued.nonce, Math.floor(LOGIN_STATE_MAX_AGE_MS / 1000), !!opts.crossSitePost));
        return issued;
    }

    /**
     * The checked state of a returning login, or null after answering 400.
     * The nonce cookie is cleared either way: it serves one return only.
     */
    function finishLoginState(req: Request, res: Response, provider: string, rawState: string, opts: { crossSitePost?: boolean } = {}): (LoginState & { returnOrigin: string }) | null {
        const cookieNonce = parseCookies(req.headers?.cookie)[`${LOGIN_COOKIE_PREFIX}${provider}`];
        res.append('Set-Cookie', loginCookie(provider, '', 0, !!opts.crossSitePost));
        const state = checkLoginState(rawState, secret, { provider, now: deps.now(), cookieNonce });
        if (!state) {
            res.status(400).json({ error: 'bad state' });
            return null;
        }
        // E60.1 — re-check the origin the state carries against today's list.
        return { ...state, returnOrigin: pickReturnOrigin(state.returnOrigin, publicBaseUrl(req), deps.allowedReturnOrigins) };
    }

    /** Shared post-login: cookie + redirect back to the app with the bearer token. */
    function completeLogin(res: Response, returnOrigin: string, account: { id: string; bannedAt: number | null }): void {
        if (account.bannedAt) {
            res.redirect(`${returnOrigin}/?authError=banned`);
            return;
        }
        const token = makeToken(account.id, secret);
        setAuthCookie(res, token);
        res.redirect(`${returnOrigin}/?authToken=${encodeURIComponent(token)}`);
    }

    interface CodeFlowProvider {
        id: string;
        creds: ProviderCreds | null;
        authUrl(cfg: OAuthProviderConfig, state: string): string;
        exchange(fetchImpl: FetchLike, cfg: OAuthProviderConfig, code: string): Promise<OAuthIdentity | null>;
    }

    /** Providers whose return is a plain GET with `code` and `state` (Discord, GitHub). */
    function registerCodeFlow(p: CodeFlowProvider): void {
        const configFor = (req: Request): OAuthProviderConfig | null =>
            p.creds ? { ...p.creds, redirectUri: `${publicBaseUrl(req)}/auth/${p.id}/callback` } : null;

        app.get(`/auth/${p.id}`, (req: Request, res: Response) => {
            const cfg = configFor(req);
            if (!cfg) { res.status(503).json({ error: `${p.id} auth not configured` }); return; }
            const { state } = beginLogin(req, res, p.id);
            res.redirect(p.authUrl(cfg, state));
        });

        app.get(`/auth/${p.id}/callback`, async (req: Request, res: Response) => {
            const cfg = configFor(req);
            if (!cfg) { res.status(503).json({ error: `${p.id} auth not configured` }); return; }
            const state = finishLoginState(req, res, p.id, queryString(req, 'state'));
            if (!state) return;
            const { returnOrigin } = state;
            try {
                const identity = await p.exchange(deps.fetch, cfg, queryString(req, 'code'));
                if (!identity) { res.redirect(`${returnOrigin}/?authError=exchange-failed`); return; }
                const account = accountStore.upsertOAuthAccount(
                    p.id, identity.providerUserId, identity.displayName, identity.avatarUrl, deps.now());
                completeLogin(res, returnOrigin, account);
            } catch (err) {
                deps.logError('auth-callback', `${p.id} login failed`, errorSummary(err));
                if (!res.headersSent) res.redirect(`${returnOrigin}/?authError=exchange-failed`);
            }
        });
    }

    app.get('/auth/providers', (_req: Request, res: Response) => {
        const providers: string[] = [];
        if (discord) providers.push('discord');
        if (github) providers.push('github');
        if (google) providers.push('google');
        if (fakeAuthEnabled) providers.push('fake');
        res.json({ providers });
    });

    registerCodeFlow({ id: 'discord', creds: discord, authUrl: buildDiscordAuthUrl, exchange: exchangeDiscordCode });
    registerCodeFlow({ id: 'github', creds: github, authUrl: buildGithubAuthUrl, exchange: exchangeGithubCode });
    registerCodeFlow({ id: 'google', creds: google, authUrl: buildGoogleAuthUrl, exchange: exchangeGoogleCode });

    // Dev/test-only fake provider — exercises the WHOLE pipeline without
    // real OAuth credentials. Hard-off in production.
    app.get('/auth/fake', (req: Request, res: Response) => {
        if (!fakeAuthEnabled) { res.status(404).json({ error: 'not found' }); return; }
        const name = queryString(req, 'name').slice(0, 32);
        if (!name) { res.status(400).json({ error: 'name required' }); return; }
        const account = accountStore.upsertOAuthAccount('fake', name, name, '', deps.now());
        if (account.bannedAt) { res.status(403).json({ error: 'banned' }); return; }
        const token = makeToken(account.id, secret);
        setAuthCookie(res, token);
        if (queryString(req, 'format') === 'json') {
            res.json({ token, account: { id: account.id, displayName: account.displayName } });
            return;
        }
        const origin = returnOriginFor(req);
        res.redirect(`${origin}/?authToken=${encodeURIComponent(token)}`);
    });

    app.get('/auth/me', (req: Request, res: Response) => {
        const acct = resolveAccount(req);
        if (!acct) { res.json({ account: null }); return; }
        res.json({
            account: {
                id: acct.id,
                provider: acct.provider,
                displayName: acct.displayName,
                avatarUrl: acct.avatarUrl,
                admin: isAdminAccount(acct),
            },
        });
    });

    app.post('/auth/logout', (_req: Request, res: Response) => {
        res.setHeader('Set-Cookie', `${AUTH_COOKIE_NAME}=; Path=/; HttpOnly; Max-Age=0`);
        res.json({ ok: true });
    });

    return { resolveAccount, isAdminAccount };
}
