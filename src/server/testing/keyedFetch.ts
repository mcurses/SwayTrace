/**
 * E60.2 — test helper: a `fetch` that behaves like the real client.
 * Before a call that names a session (in the URL or as `sessionId` /
 * `hostSessionId` in the body) it claims that session's key once and
 * sends it as `x-session-key`. Tests of the authorisation rules
 * themselves use the plain global fetch instead.
 */

const SESSION_URL = /\/session\/([A-Za-z0-9_-]{8,64})(?:\/|$|\?)/;

export interface KeyedFetch {
    (url: string, init?: RequestInit): Promise<Response>;
    keyFor(sessionId: string): Promise<string>;
}

export function makeKeyedFetch(base: string): KeyedFetch {
    const keys = new Map<string, string>();

    const keyFor = async (sessionId: string): Promise<string> => {
        const known = keys.get(sessionId);
        if (known) return known;
        const res = await fetch(`${base}/session/${sessionId}/claim`, { method: 'POST' });
        const body = await res.json().catch(() => ({})) as { key?: string };
        const key = body.key ?? '';
        if (key) keys.set(sessionId, key);
        return key;
    };

    const keyed = (async (url: string, init: RequestInit = {}) => {
        let sessionId = SESSION_URL.exec(url)?.[1];
        if (!sessionId && typeof init.body === 'string') {
            try {
                const parsed = JSON.parse(init.body);
                const named = parsed?.sessionId ?? parsed?.hostSessionId;
                if (typeof named === 'string') sessionId = named;
            } catch { /* not JSON — no session named */ }
        }
        if (!sessionId || url.endsWith('/claim')) return fetch(url, init);
        const key = await keyFor(sessionId);
        const headers = { ...(init.headers as Record<string, string> | undefined), 'x-session-key': key };
        return fetch(url, { ...init, headers });
    }) as KeyedFetch;
    keyed.keyFor = keyFor;
    return keyed;
}
