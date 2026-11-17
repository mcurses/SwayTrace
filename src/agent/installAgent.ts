/**
 * E62.3 — the test API (`window.__SWAYTRACE_AGENT__`, about 1100 lines) is for
 * the browser probes and for debugging. A normal player never needs it, so it
 * lives in its own chunk and is fetched only where it is wanted:
 *   - on a local development host (where the probes run),
 *   - with `?agent=1` in the address,
 *   - or with `localStorage['swaytrace.agent'] = '1'` (survives reloads, e.g. on a phone).
 */

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);
export const AGENT_STORAGE_KEY = 'swaytrace.agent';

export function wantsAgent(
    location: { hostname: string; search: string },
    storage: { getItem(key: string): string | null } | null,
): boolean {
    if (LOCAL_HOSTS.has(location.hostname)) return true;
    try {
        if (new URLSearchParams(location.search).get('agent') === '1') return true;
        if (storage && storage.getItem(AGENT_STORAGE_KEY) === '1') return true;
    } catch {
        // Storage can be denied (private mode); treat as not wanted.
    }
    return false;
}

interface AgentModule { default: new (game: never) => unknown }

export interface InstallOptions {
    /** Where the API is published; `window` in the browser. */
    target?: Record<string, unknown>;
    wanted?: boolean;
    load?: () => Promise<AgentModule>;
}

const installed = new WeakMap<object, Promise<void>>();

/** Publishes the test API for this game. Safe to call more than once: it is built once per game. */
export function installAgent(game: object, options: InstallOptions = {}): Promise<void> {
    const existing = installed.get(game);
    if (existing) return existing;
    const hasWindow = typeof window !== 'undefined';
    const target = options.target ?? (hasWindow ? (window as unknown as Record<string, unknown>) : null);
    const wanted = options.wanted ?? (hasWindow && wantsAgent(window.location, safeStorage()));
    const load = options.load ?? (() => import(/* webpackChunkName: "agent" */ './AgentFacade') as unknown as Promise<AgentModule>);
    const done = (!target || !wanted)
        ? Promise.resolve()
        : load().then((mod) => { target.__SWAYTRACE_AGENT__ = new mod.default(game as never); });
    installed.set(game, done);
    return done;
}

function safeStorage(): Storage | null {
    try { return window.localStorage; } catch { return null; }
}
