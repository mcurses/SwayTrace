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
    AUTH_COOKIE_NAME, buildDiscordAuthUrl, buildGithubAuthUrl, buildState,
    exchangeDiscordCode, exchangeGithubCode, makeToken, parseCookies,
    verifyState, verifyToken, type FetchLike, type OAuthProviderConfig,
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
        res.setHeader('Set-Cookie',
            `${AUTH_COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax${isProd ? '; Secure' : ''}; Max-Age=2592000`);
    }

    // E60.1 — a finished login only ever returns to this server's own
    // origin or an allowlisted one. The token travels with that
    // redirect, so an arbitrary `?return=` must not be honoured.
    function returnOriginFor(req: Request): string {
        return pickReturnOrigin(queryString(req, 'return'), publicBaseUrl(req), deps.allowedReturnOrigins);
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

    app.get('/auth/providers', (_req: Request, res: Response) => {
        const providers: string[] = [];
        if (discord) providers.push('discord');
        if (github) providers.push('github');
        if (fakeAuthEnabled) providers.push('fake');
        res.json({ providers });
    });

    app.get('/auth/discord', (req: Request, res: Response) => {
        if (!discord) { res.status(503).json({ error: 'discord auth not configured' }); return; }
        const origin = returnOriginFor(req);
        const state = buildState(origin, secret);
        res.redirect(buildDiscordAuthUrl(
            { ...discord, redirectUri: `${publicBaseUrl(req)}/auth/discord/callback` }, state));
    });

    app.get('/auth/discord/callback', async (req: Request, res: Response) => {
        if (!discord) { res.status(503).json({ error: 'discord auth not configured' }); return; }
        const state = verifyState(queryString(req, 'state'), secret);
        if (!state) { res.status(400).json({ error: 'bad state' }); return; }
        // E60.1 — the state is signed, but states issued before the return
        // allowlist existed may still be around: re-check the origin.
        const returnOrigin = pickReturnOrigin(state.returnOrigin, publicBaseUrl(req), deps.allowedReturnOrigins);
        try {
            const identity = await exchangeDiscordCode(deps.fetch,
                { ...discord, redirectUri: `${publicBaseUrl(req)}/auth/discord/callback` },
                queryString(req, 'code'));
            if (!identity) { res.redirect(`${returnOrigin}/?authError=exchange-failed`); return; }
            const account = accountStore.upsertOAuthAccount(
                'discord', identity.providerUserId, identity.displayName, identity.avatarUrl, deps.now());
            completeLogin(res, returnOrigin, account);
        } catch (err) {
            deps.logError('auth-callback', 'discord login failed', err);
            if (!res.headersSent) res.redirect(`${returnOrigin}/?authError=exchange-failed`);
        }
    });

    app.get('/auth/github', (req: Request, res: Response) => {
        if (!github) { res.status(503).json({ error: 'github auth not configured' }); return; }
        const origin = returnOriginFor(req);
        const state = buildState(origin, secret);
        res.redirect(buildGithubAuthUrl(
            { ...github, redirectUri: `${publicBaseUrl(req)}/auth/github/callback` }, state));
    });

    app.get('/auth/github/callback', async (req: Request, res: Response) => {
        if (!github) { res.status(503).json({ error: 'github auth not configured' }); return; }
        const state = verifyState(queryString(req, 'state'), secret);
        if (!state) { res.status(400).json({ error: 'bad state' }); return; }
        // E60.1 — the state is signed, but states issued before the return
        // allowlist existed may still be around: re-check the origin.
        const returnOrigin = pickReturnOrigin(state.returnOrigin, publicBaseUrl(req), deps.allowedReturnOrigins);
        try {
            const identity = await exchangeGithubCode(deps.fetch,
                { ...github, redirectUri: `${publicBaseUrl(req)}/auth/github/callback` },
                queryString(req, 'code'));
            if (!identity) { res.redirect(`${returnOrigin}/?authError=exchange-failed`); return; }
            const account = accountStore.upsertOAuthAccount(
                'github', identity.providerUserId, identity.displayName, identity.avatarUrl, deps.now());
            completeLogin(res, returnOrigin, account);
        } catch (err) {
            deps.logError('auth-callback', 'github login failed', err);
            if (!res.headersSent) res.redirect(`${returnOrigin}/?authError=exchange-failed`);
        }
    });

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
