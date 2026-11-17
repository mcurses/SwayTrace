/**
 * E60.2 — the secret key of this tab's session.
 *
 * The session id is public: it travels in every position frame and
 * shows up in room lists and leaderboards. What proves to the server
 * that a call really comes from this tab is a key the server issues
 * once per id (`POST /session/:id/claim`). It lives in sessionStorage
 * next to the id, so it survives a reload and is not shared between
 * tabs.
 *
 * Once per page load the key is confirmed with the server; that also
 * heals a server whose database was reset (the id is simply claimed
 * again). If the server says the id belongs to someone else, the
 * stored id is dropped and the page reloads once with a fresh one.
 */

import { SESSION_ID_STORAGE_KEY } from './SessionId';

const STORAGE_KEY = 'swaytrace.sessionKey';

type FetchLike = (url: string, init?: { method?: string; headers?: Record<string, string> }) => Promise<{
    ok: boolean;
    status: number;
    json: () => Promise<unknown>;
}>;

interface Entry {
    key: string | null;
    /** The server refused the id for good (409) — do not ask again. */
    refused: boolean;
    pending: Promise<string | null> | null;
}

const entries = new Map<string, Entry>();

function storage(): Storage | null {
    try {
        return typeof window !== 'undefined' ? window.sessionStorage : null;
    } catch {
        return null;
    }
}

function readStored(sessionId: string): string | null {
    try {
        const raw = storage()?.getItem(STORAGE_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw) as { id?: unknown; key?: unknown };
        return parsed.id === sessionId && typeof parsed.key === 'string' && parsed.key ? parsed.key : null;
    } catch {
        return null;
    }
}

function writeStored(sessionId: string, key: string): void {
    try { storage()?.setItem(STORAGE_KEY, JSON.stringify({ id: sessionId, key })); } catch { /* memory only */ }
}

const RELOADED_FLAG = 'swaytrace.sessionKey.reloaded';

/**
 * The server says this id is someone else's. Forget it and load the page
 * once more, which starts with a fresh id; the flag stops a reload loop
 * should that one be refused too.
 */
function dropStoredIdentity(): void {
    try {
        const s = storage();
        s?.removeItem(STORAGE_KEY);
        s?.removeItem(SESSION_ID_STORAGE_KEY);
        if (!s || s.getItem(RELOADED_FLAG)) return;
        s.setItem(RELOADED_FLAG, '1');
        window.location.reload();
    } catch { /* nothing stored, or no page to reload */ }
}

/** The key if this page already has it confirmed; never talks to the server. */
export function peekSessionKey(sessionId: string): string | null {
    return entries.get(sessionId)?.key ?? null;
}

/**
 * Resolves to the confirmed key, or null when the server is unreachable
 * (asked again on the next call) or refused the id (not asked again).
 */
export function ensureSessionKey(
    baseUrl: string,
    sessionId: string,
    fetchImpl: FetchLike = (url, init) => fetch(url, init),
): Promise<string | null> {
    let entry = entries.get(sessionId);
    if (!entry) {
        entry = { key: null, refused: false, pending: null };
        entries.set(sessionId, entry);
    }
    if (entry.key !== null) return Promise.resolve(entry.key);
    if (entry.refused) return Promise.resolve(null);
    if (entry.pending) return entry.pending;

    const e = entry;
    const stored = readStored(sessionId);
    e.pending = (async () => {
        try {
            const res = await fetchImpl(`${baseUrl}/session/${encodeURIComponent(sessionId)}/claim`, {
                method: 'POST',
                headers: stored ? { 'x-session-key': stored } : {},
            });
            if (res.status === 409) {
                e.refused = true;
                dropStoredIdentity();
                return null;
            }
            if (!res.ok) return null;
            const body = await res.json() as { key?: unknown };
            const key = typeof body.key === 'string' && body.key ? body.key : stored;
            if (!key) return null;
            if (key !== stored) writeStored(sessionId, key);
            try { storage()?.removeItem(RELOADED_FLAG); } catch { /* nothing stored */ }
            e.key = key;
            return key;
        } catch {
            return null;
        } finally {
            e.pending = null;
        }
    })();
    return e.pending;
}

/** Test hook — forget everything this module learned. */
export function __resetSessionKeysForTests(): void {
    entries.clear();
}
