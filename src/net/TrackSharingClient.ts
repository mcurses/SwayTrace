import { TrackBundle } from "../editor/EditorState";
import { getSessionId } from "./SessionId";
import { authHeaders } from "./AuthClient";

/**
 * Client for the server's /tracks REST endpoints (added in E05).
 * Returns null on any failure — callers decide whether to surface a
 * user-visible error or quietly fall back to a default.
 */

const SHARED_ID_PATTERN = /^[a-z0-9]{8,32}$/;
const SHARED_TRACK_PREFIX = "shared_";

export function isSharedTrackId(id: string): boolean {
    return SHARED_ID_PATTERN.test(id);
}

export function localIdForShared(serverId: string): string {
    return `${SHARED_TRACK_PREFIX}${serverId}`;
}

function resolveBaseUrl(): string {
    if (typeof location === "undefined") {
        return "http://localhost:3000";
    }
    switch (location.hostname) {
        case "localhost":
            return "http://localhost:3000";
        case "cars.puhoy.net":
            return "https://cars.puhoy.net";
        default:
            return `${location.protocol}//${location.host}`;
    }
}

export async function fetchSharedTrack(serverId: string): Promise<TrackBundle | null> {
    if (!isSharedTrackId(serverId)) {
        return null;
    }
    // 5s timeout — without this, an unreachable server hangs the entire
    // game bootstrap (URL has ?track=… ⇒ Game.setup awaits this fetch
    // before showing anything).
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
        const res = await fetch(`${resolveBaseUrl()}/tracks/${serverId}`, { signal: controller.signal });
        if (!res.ok) {
            return null;
        }
        const bundle = (await res.json()) as TrackBundle;
        return bundle;
    } catch (err) {
        console.error("Failed to fetch shared track", serverId, err);
        return null;
    } finally {
        clearTimeout(timer);
    }
}

/**
 * What the server answered to an upload. A refusal has `id: ''`, the
 * server's `reason`, and (S63.9) the HTTP status, so a 401 can lead to sign-in.
 */
export interface PublishResponse {
    id: string;
    url: string;
    status?: string;
    reason?: string;
    httpStatus?: number;
}

export async function publishSharedTrack(
    bundle: TrackBundle,
    options: { previousSharedId?: string } = {},
): Promise<PublishResponse | null> {
    try {
        // E30.2 — stamp the publisher's per-tab sessionId so the
        // server can store + surface author attribution.
        // E56.2 — uploads are account-gated: attach the bearer token;
        // previousSharedId marks a re-publish of an own track (exempt
        // from the daily quota, resets moderation to pending).
        const payload = {
            ...bundle,
            authorSessionId: getSessionId(),
            previousSharedId: options.previousSharedId,
        };
        const res = await fetch(`${resolveBaseUrl()}/tracks`, {
            method: "POST",
            headers: { "Content-Type": "application/json", ...authHeaders() },
            body: JSON.stringify(payload),
        });
        if (!res.ok) {
            // Surface the server's reason (P090/E56) so the UI can show
            // a useful toast instead of a generic failure.
            try {
                const body = await res.json() as { reason?: string };
                return { id: '', url: '', reason: body?.reason ?? `HTTP ${res.status}`, httpStatus: res.status };
            } catch {
                return null;
            }
        }
        return await res.json();
    } catch (err) {
        console.error("Failed to publish track", err);
        return null;
    }
}

export interface SharedTrackListItem {
    id: string;
    name: string;
    createdAt: number;
    /** E30.1 — opaque sessionId of the publisher (or '' if anonymous). */
    authorSessionId?: string;
    /** E30.1 — display name joined from the sessions table at list time. */
    authorName?: string;
    /** E56.3 — present in `mine` mode only: pending | approved | rejected. */
    status?: string;
    rejectReason?: string;
}

export type SharedTrackListResult =
    | { ok: true; items: SharedTrackListItem[] }
    | { ok: false; message: string };

export const TRACK_SERVER_UNREACHABLE = "Can't reach the track server. Check your connection and press Refresh.";

/**
 * E61.5 — the list, or why there is none. An unreachable server must not
 * look like "nobody has shared a track yet".
 */
export async function listSharedTracksResult(options: { mine?: boolean } = {}): Promise<SharedTrackListResult> {
    try {
        const url = options.mine ? `${resolveBaseUrl()}/tracks?mine=1` : `${resolveBaseUrl()}/tracks`;
        const res = await fetch(url, options.mine ? { headers: authHeaders() } : undefined);
        if (!res.ok) {
            return { ok: false, message: `The track server answered with an error (${res.status}). Press Refresh to try again.` };
        }
        return { ok: true, items: (await res.json()) as SharedTrackListItem[] };
    } catch (err) {
        console.error("Failed to list shared tracks", err);
        return { ok: false, message: TRACK_SERVER_UNREACHABLE };
    }
}

export async function listSharedTracks(options: { mine?: boolean } = {}): Promise<SharedTrackListItem[]> {
    const result = await listSharedTracksResult(options);
    return result.ok ? result.items : [];
}

/** S63.9 — what came of a report, one case per server answer. */
export type ReportOutcome =
    | { kind: 'reported'; alreadyReported: boolean; quarantined: boolean }
    | { kind: 'sign-in' }
    | { kind: 'own-track' }
    | { kind: 'gone' }
    | { kind: 'failed'; reason: string }
    | { kind: 'unreachable' };

/** E56.3 — report a community track (signed-in players only). */
export async function reportSharedTrack(serverId: string): Promise<ReportOutcome> {
    let res: Response;
    try {
        res = await fetch(`${resolveBaseUrl()}/tracks/${encodeURIComponent(serverId)}/report`, {
            method: 'POST',
            headers: authHeaders(),
        });
    } catch {
        return { kind: 'unreachable' };
    }
    let body: { reason?: string; alreadyReported?: boolean; quarantined?: boolean } = {};
    try {
        body = (await res.json()) as typeof body;
    } catch { /* an answer without a body is judged by its status */ }
    if (res.ok) {
        return { kind: 'reported', alreadyReported: body.alreadyReported === true, quarantined: body.quarantined === true };
    }
    if (res.status === 401) return { kind: 'sign-in' };
    if (res.status === 404) return { kind: 'gone' };
    if (res.status === 400 && /own track/i.test(body.reason ?? '')) return { kind: 'own-track' };
    return { kind: 'failed', reason: body.reason ?? `HTTP ${res.status}` };
}
