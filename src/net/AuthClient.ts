/**
 * E56 — client side of the account system. Accounts gate UPLOADS only;
 * everything else works anonymously.
 *
 * Token lifecycle: the OAuth callback redirects back to the app with
 * `?authToken=<signed>`; we stash it in localStorage and strip the URL.
 * Requests attach it as `Authorization: Bearer` (works across the dev
 * :9000 → :3000 origin split; see server authService for the design).
 */

const TOKEN_KEY = 'swaytrace.authToken';

export interface AccountInfo {
    id: string;
    provider: string;
    displayName: string;
    avatarUrl: string;
    admin: boolean;
}

function resolveBaseUrl(): string {
    if (typeof location === 'undefined') return 'http://localhost:3000';
    switch (location.hostname) {
        case 'localhost':
        case '127.0.0.1':
            return 'http://localhost:3000';
        case 'cars.puhoy.net':
            return 'https://cars.puhoy.net';
        default:
            return `${location.protocol}//${location.host}`;
    }
}

export function getAuthToken(): string | null {
    try {
        return localStorage.getItem(TOKEN_KEY);
    } catch {
        return null;
    }
}

export function setAuthToken(token: string | null): void {
    try {
        if (token) localStorage.setItem(TOKEN_KEY, token);
        else localStorage.removeItem(TOKEN_KEY);
    } catch { /* storage unavailable */ }
}

export function authHeaders(): Record<string, string> {
    const token = getAuthToken();
    return token ? { authorization: `Bearer ${token}` } : {};
}

/**
 * Page-load bootstrap: pick up ?authToken / ?authError from the OAuth
 * redirect, persist the token, and strip the params from the URL.
 */
export function bootstrapAuthFromUrl(): { token: string | null; error: string | null } {
    if (typeof window === 'undefined') return { token: null, error: null };
    let token: string | null = null;
    let error: string | null = null;
    try {
        const params = new URLSearchParams(window.location.search);
        token = params.get('authToken');
        error = params.get('authError');
        if (token || error) {
            params.delete('authToken');
            params.delete('authError');
            const rest = params.toString();
            const clean = `${window.location.pathname}${rest ? `?${rest}` : ''}${window.location.hash}`;
            window.history.replaceState(null, '', clean);
        }
        if (token) setAuthToken(token);
    } catch { /* ignore malformed URLs */ }
    return { token, error };
}

export async function fetchMe(): Promise<AccountInfo | null> {
    try {
        const res = await fetch(`${resolveBaseUrl()}/auth/me`, { headers: authHeaders() });
        if (!res.ok) return null;
        const body = await res.json() as { account: AccountInfo | null };
        return body.account;
    } catch {
        return null;
    }
}

/**
 * S63.9 — like fetchMe, but tells "not signed in" (reachable, no account)
 * apart from "the server did not answer".
 */
export async function fetchMeResult(): Promise<{ reachable: boolean; account: AccountInfo | null }> {
    try {
        const res = await fetch(`${resolveBaseUrl()}/auth/me`, { headers: authHeaders() });
        if (!res.ok) return { reachable: false, account: null };
        const body = await res.json() as { account: AccountInfo | null };
        return { reachable: true, account: body.account ?? null };
    } catch {
        return { reachable: false, account: null };
    }
}

/**
 * The address that starts a sign-in. `playerName` (E65.4) is the in-game
 * name; a provider that may send no name (Apple) uses it for a new account.
 */
export function loginUrl(provider: string, playerName?: string): string {
    const origin = typeof location !== 'undefined' ? location.origin : '';
    const name = playerName?.trim();
    return `${resolveBaseUrl()}/auth/${provider}?return=${encodeURIComponent(origin)}${name ? `&name=${encodeURIComponent(name)}` : ''}`;
}

export async function fetchProviders(): Promise<string[]> {
    return (await fetchProvidersResult()) ?? [];
}

/**
 * E65.7 — the providers the server offers, or null when it could not be
 * asked, so "no sign-in on this server" is not claimed for a server that
 * is merely unreachable.
 */
export async function fetchProvidersResult(): Promise<string[] | null> {
    try {
        const res = await fetch(`${resolveBaseUrl()}/auth/providers`);
        if (!res.ok) return null;
        const body = await res.json() as { providers?: unknown };
        return Array.isArray(body.providers) ? body.providers.filter((p): p is string => typeof p === 'string') : null;
    } catch {
        return null;
    }
}

export async function logout(): Promise<void> {
    setAuthToken(null);
    try {
        await fetch(`${resolveBaseUrl()}/auth/logout`, { method: 'POST' });
    } catch { /* cookie clear is best-effort */ }
}
