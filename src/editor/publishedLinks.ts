import type { DraftStorage } from './editorDraft';

/**
 * S63.9 — two small notes in the browser, kept apart from track storage
 * (their keys do not start with `customTracks`, which track storage scans):
 *
 * - which server track a local track was published as, and by which account,
 *   so publishing it again updates that upload instead of adding a second;
 * - "reopen this track in the editor to publish it", written just before the
 *   sign-in redirect leaves the page and read once when the page comes back.
 */
export const PUBLISHED_KEY = 'publishedTracks.v1';
export const PENDING_PUBLISH_KEY = 'publishAfterSignIn.v1';
/** A sign-in that takes longer than this is treated as abandoned. */
export const PENDING_PUBLISH_MAX_AGE_MS = 30 * 60 * 1000;

export interface PublishedLink {
    serverId: string;
    accountId: string;
    publishedAt: number;
}

function isLink(value: unknown): value is PublishedLink {
    if (typeof value !== 'object' || value === null) return false;
    const v = value as Partial<PublishedLink>;
    return typeof v.serverId === 'string' && typeof v.accountId === 'string' && typeof v.publishedAt === 'number';
}

function readAll(storage: DraftStorage): Record<string, unknown> {
    try {
        const raw = storage.getItem(PUBLISHED_KEY);
        if (raw === null) return {};
        const parsed: unknown = JSON.parse(raw);
        return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {};
    } catch {
        return {};
    }
}

export function readPublishedLink(storage: DraftStorage, localId: string): PublishedLink | null {
    const entry = readAll(storage)[localId];
    return isLink(entry) ? entry : null;
}

/** True when it was written. A failed write only means the next publish adds a new upload. */
export function rememberPublishedLink(storage: DraftStorage, localId: string, link: PublishedLink): boolean {
    try {
        const all = readAll(storage);
        all[localId] = link;
        storage.setItem(PUBLISHED_KEY, JSON.stringify(all));
        return true;
    } catch {
        return false;
    }
}

export function markPublishAfterSignIn(storage: DraftStorage, trackId: string, now: number): boolean {
    try {
        storage.setItem(PENDING_PUBLISH_KEY, JSON.stringify({ trackId, at: now }));
        return true;
    } catch {
        return false;
    }
}

/** The track to reopen for publishing, or null. Always removes the note: it is used once. */
export function takePublishAfterSignIn(storage: DraftStorage, now: number): string | null {
    try {
        const raw = storage.getItem(PENDING_PUBLISH_KEY);
        if (raw === null) return null;
        storage.removeItem(PENDING_PUBLISH_KEY);
        const parsed: unknown = JSON.parse(raw);
        if (typeof parsed !== 'object' || parsed === null) return null;
        const p = parsed as { trackId?: unknown; at?: unknown };
        if (typeof p.trackId !== 'string' || typeof p.at !== 'number') return null;
        if (now - p.at > PENDING_PUBLISH_MAX_AGE_MS || now < p.at) return null;
        return p.trackId;
    } catch {
        return null;
    }
}

/**
 * On page load: the track to reopen in the editor with the publish dialog.
 * Only a page that came back from sign-in (a token or a sign-in error in the
 * URL) reopens it; any load drops the note, so it is used at most once.
 */
export function trackToPublishOnBoot(
    storage: DraftStorage,
    authBoot: { token: string | null; error: string | null },
    now: number,
): string | null {
    const trackId = takePublishAfterSignIn(storage, now);
    return authBoot.token || authBoot.error ? trackId : null;
}
