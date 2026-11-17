/**
 * E28.2 — per-tab session identity.
 *
 * sessionStorage is per-tab in browsers: it persists across reloads in
 * the same tab but is NOT shared between tabs or windows. That's the
 * exact semantics we want — reload-survives-reload AND two tabs = two
 * players.
 *
 * Lazily creates a 16-char base36 id on first call and caches it in
 * sessionStorage. Falls back to an in-memory id when sessionStorage is
 * unavailable (e.g. SSR, locked-down iframe) so callers don't have to
 * branch.
 */

export const SESSION_ID_STORAGE_KEY = 'swaytrace.sessionId';
const STORAGE_KEY = SESSION_ID_STORAGE_KEY;
const ID_LENGTH = 16;
const ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';

let cached: string | null = null;

function generateId(): string {
    let out = '';
    for (let i = 0; i < ID_LENGTH; i++) {
        out += ALPHABET[Math.floor(Math.random() * ALPHABET.length)];
    }
    return out;
}

export function getSessionId(): string {
    if (cached !== null) return cached;
    let storage: Storage | null = null;
    try {
        storage = typeof window !== 'undefined' ? window.sessionStorage : null;
    } catch {
        storage = null;
    }
    if (storage) {
        const existing = storage.getItem(STORAGE_KEY);
        if (existing && existing.length >= 8) {
            cached = existing;
            return cached;
        }
        const fresh = generateId();
        try { storage.setItem(STORAGE_KEY, fresh); } catch { /* ignore */ }
        cached = fresh;
        return cached;
    }
    cached = generateId();
    return cached;
}

/** Test hook — clears the in-memory cache so a test can start fresh. */
export function __resetSessionIdCacheForTests(): void {
    cached = null;
}
