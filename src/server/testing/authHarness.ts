/**
 * E65 — mounts the sign-in routes on a fresh Express app with a tmp
 * account database and a stubbed `fetch`, so provider replies can be
 * scripted and nothing ever reaches a real provider.
 */
import express from 'express';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AccountStore } from '../accountStore';
import { registerAuthRoutes, type AuthEnv, type AuthRoutes } from '../authRoutes';
import type { FetchLike } from '../authService';

export const SECRET = 'test-secret-for-the-auth-route-tests';
export const APP_ORIGIN = 'http://localhost:9000';

export interface StubReply {
    ok?: boolean;
    status?: number;
    body: unknown;
}

export interface AuthHarness {
    base: string;
    store: AccountStore;
    routes: AuthRoutes;
    /** Every call the routes made to a provider: url + init. */
    calls: Array<{ url: string; init: unknown }>;
    /** Queue the next provider replies, in order. */
    reply(...replies: StubReply[]): void;
    clock: { now: number };
    logged: unknown[][];
    close(): Promise<void>;
}

export async function startAuthHarness(env: AuthEnv): Promise<AuthHarness> {
    const dir = mkdtempSync(join(tmpdir(), 'swaytrace-auth-'));
    const store = new AccountStore(join(dir, 'accounts.db'));
    const queue: StubReply[] = [];
    const calls: Array<{ url: string; init: unknown }> = [];
    const clock = { now: 1_800_000_000_000 };
    const logged: unknown[][] = [];
    const fetchStub: FetchLike = async (url, init) => {
        calls.push({ url, init });
        const next = queue.shift();
        if (!next) throw new Error(`unexpected provider call to ${url}`);
        return { ok: next.ok ?? true, status: next.status ?? 200, json: async () => next.body };
    };
    const app = express();
    const routes = registerAuthRoutes(app, {
        accountStore: store,
        secret: SECRET,
        env,
        fetch: fetchStub,
        now: () => clock.now,
        allowedReturnOrigins: [APP_ORIGIN],
        logError: (...args: unknown[]) => { logged.push(args); },
    });
    const server: Server = await new Promise((resolve) => {
        const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const { port } = server.address() as AddressInfo;
    return {
        base: `http://127.0.0.1:${port}`,
        store,
        routes,
        calls,
        reply: (...replies) => { queue.push(...replies); },
        clock,
        logged,
        close: async () => {
            await new Promise<void>((resolve) => server.close(() => resolve()));
            store.close();
            rmSync(dir, { recursive: true, force: true });
        },
    };
}

/** GET/POST without following redirects. */
export function call(url: string, init: RequestInit = {}): Promise<globalThis.Response> {
    return fetch(url, { redirect: 'manual', ...init });
}

/** All `Set-Cookie` lines of a response. */
export function setCookies(res: globalThis.Response): string[] {
    return res.headers.getSetCookie();
}

/** `name=value` of the cookie called `name`, for a `Cookie` header. */
export function cookiePair(res: globalThis.Response, name: string): string {
    const line = setCookies(res).find((c) => c.startsWith(`${name}=`));
    if (!line) throw new Error(`no ${name} cookie set`);
    return line.split(';')[0];
}

/** Starts a login and returns what the browser would hold afterwards. */
export async function startLogin(base: string, provider: string, query = `return=${encodeURIComponent(APP_ORIGIN)}`): Promise<{
    location: URL; state: string; cookie: string; res: globalThis.Response;
}> {
    const res = await call(`${base}/auth/${provider}?${query}`);
    if (res.status !== 302) throw new Error(`start ${provider}: ${res.status}`);
    const location = new URL(res.headers.get('location') ?? '');
    return { location, state: location.searchParams.get('state') ?? '', cookie: cookiePair(res, `swaytrace_login_${provider}`), res };
}
