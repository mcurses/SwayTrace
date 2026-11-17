/**
 * E28.3 — client-side session bootstrap + persistence helpers.
 *
 * Wraps the server's /session/:id endpoints (E28.1). The Game awaits
 * `fetchSnapshot()` during setup so the first frame paints with the
 * restored trackId/pose/best-laps. Subsequent writes go through
 * `saveSession` / `saveBestLap` / `saveBeacon`.
 *
 * Network failures degrade gracefully — fetch returns null, saves are
 * fire-and-forget. We never block gameplay on the server being up.
 */

import { getSessionId } from './SessionId';
import { defaultApiBaseUrl } from './apiBaseUrl';
import { ensureSessionKey, peekSessionKey } from './SessionKey';
import { failureFromResponse, SERVER_UNREACHABLE } from './failureReason';

export interface LastPose {
    x: number;
    y: number;
    angle: number;
    layer: number;
}

export interface BestLapEntry {
    trackId: string;
    bestMs: number;
    pathDownsampled: Array<[number, number]>;
    ghostFrames: unknown[];
    updatedAt: number;
}

export interface SessionSnapshot {
    id: string;
    trackId: string | null;
    carType: string | null;
    name: string | null;
    lastPose: LastPose | null;
    bestLaps: BestLapEntry[];
    updatedAt: number;
}

export interface SessionUpdate {
    trackId?: string;
    carType?: string;
    name?: string;
    lastPose?: LastPose;
}

export interface BestLapPayload {
    trackId: string;
    bestMs: number;
    pathDownsampled: Array<[number, number]>;
    ghostFrames: unknown[];
    /** E55.2 — car the lap was driven with ('unknown' server-side when absent). */
    carType?: string;
}

export interface WorldClock {
    worldStartEpochMs: number;
    cycleMs: number;
    serverNow: number;
}

export interface LeaderboardEntry {
    sessionId: string;
    playerName: string;
    bestMs: number;
    updatedAt: number;
    /** E55.2 — 'unknown' on legacy rows. */
    carType?: string;
}

export interface RoomSummary {
    id: string;
    name: string;
    hostSessionId: string;
    hostName: string;
    currentTrackId: string;
    participantCount: number;
    createdAt: number;
    // E54.1 — host-editable settings + listing visibility.
    isPublic?: boolean;
    settings?: {
        raceDurationMs: number;
        carPolicy: string;
        maxPlayers: number;
    };
    // E54.3 — browser-ready extras on the LIST endpoint only.
    trackName?: string;
    raceStatus?: { phase: string; msRemaining: number };
}

export type RoomLookup =
    | { status: 'ok'; room: RoomSummary }
    | { status: 'gone' }
    | { status: 'unreachable' };

export class SessionClient {
    private baseUrl: string;
    private sessionId: string;

    private readonly keyProvider: () => Promise<string | null>;
    /** E61.5 — why the last host / join / start-race call failed, in plain words; null after a success. */
    lastError: string | null = null;
    /** E61.5 — why the public room list could not be loaded; null when it loaded (even if empty). */
    roomListError: string | null = null;
    /** Last key the provider yielded — the unload beacon cannot wait for a promise. */
    private knownKey: string | null = null;

    /**
     * E60.2 — `keyProvider` resolves the session's secret key. The game
     * (no arguments) claims it from the server; a caller that injects its
     * own session id also injects how that id's key is obtained.
     */
    constructor(baseUrl?: string, sessionId?: string, keyProvider?: () => Promise<string | null>) {
        this.baseUrl = (baseUrl ?? defaultApiBaseUrl()).replace(/\/$/, '');
        this.sessionId = sessionId ?? getSessionId();
        this.keyProvider = keyProvider
            ?? (sessionId === undefined
                ? () => ensureSessionKey(this.baseUrl, this.sessionId)
                : () => Promise.resolve(null));
    }

    /** Headers for a call made in this session's name: the key, once known. */
    private async sessionHeaders(base: Record<string, string> = {}): Promise<Record<string, string>> {
        const key = await this.keyProvider();
        if (key) this.knownKey = key;
        return key ? { ...base, 'x-session-key': key } : base;
    }

    getSessionId(): string { return this.sessionId; }

    /**
     * P089 — world clock anchor for server-authoritative time-of-day.
     * Returns null when the endpoint is unreachable; caller falls back
     * to the local advanceTime path.
     */
    /**
     * E29.5 — top N best laps for the given trackId across all sessions.
     * Returns an empty array when the endpoint is unreachable.
     */
    async fetchLeaderboard(trackId: string, limit: number = 10, carType?: string): Promise<LeaderboardEntry[]> {
        if (!trackId) return [];
        try {
            const carParam = carType ? `&car=${encodeURIComponent(carType)}` : '';
            const url = `${this.baseUrl}/leaderboard/${encodeURIComponent(trackId)}?limit=${limit}${carParam}`;
            const res = await fetch(url);
            if (!res.ok) return [];
            const body = await res.json() as { entries?: LeaderboardEntry[] };
            return Array.isArray(body.entries) ? body.entries : [];
        } catch (err) {
            console.warn('[SessionClient] fetchLeaderboard failed', err);
            return [];
        }
    }

    async fetchWorldClock(): Promise<WorldClock | null> {
        try {
            const res = await fetch(`${this.baseUrl}/world-clock`);
            if (!res.ok) return null;
            return await res.json() as WorldClock;
        } catch (err) {
            console.warn('[SessionClient] fetchWorldClock failed', err);
            return null;
        }
    }

    async fetchSnapshot(): Promise<SessionSnapshot | null> {
        try {
            const headers = await this.sessionHeaders();
            const res = Object.keys(headers).length > 0
                ? await fetch(`${this.baseUrl}/session/${this.sessionId}`, { headers })
                : await fetch(`${this.baseUrl}/session/${this.sessionId}`);
            if (res.status === 404) return null;
            if (!res.ok) {
                console.warn('[SessionClient] fetchSnapshot non-ok', res.status);
                return null;
            }
            return await res.json() as SessionSnapshot;
        } catch (err) {
            console.warn('[SessionClient] fetchSnapshot failed', err);
            return null;
        }
    }

    async saveSession(patch: SessionUpdate): Promise<void> {
        try {
            await fetch(`${this.baseUrl}/session/${this.sessionId}`, {
                method: 'POST',
                headers: await this.sessionHeaders({ 'content-type': 'application/json' }),
                body: JSON.stringify(patch),
            });
        } catch (err) {
            console.warn('[SessionClient] saveSession failed', err);
        }
    }

    async saveBestLap(payload: BestLapPayload): Promise<{ accepted: boolean } | null> {
        try {
            const res = await fetch(`${this.baseUrl}/session/${this.sessionId}/best-lap`, {
                method: 'POST',
                headers: await this.sessionHeaders({ 'content-type': 'application/json' }),
                body: JSON.stringify(payload),
            });
            if (!res.ok) return null;
            return await res.json() as { accepted: boolean };
        } catch (err) {
            console.warn('[SessionClient] saveBestLap failed', err);
            return null;
        }
    }

    // --- E31.3 — room helpers ---

    async createRoom(payload: { name: string; currentTrackId?: string; isPublic?: boolean }): Promise<{ id: string } | null> {
        try {
            const res = await fetch(`${this.baseUrl}/rooms`, {
                method: 'POST',
                headers: await this.sessionHeaders({ 'content-type': 'application/json' }),
                body: JSON.stringify({ ...payload, hostSessionId: this.sessionId }),
            });
            if (!res.ok) {
                this.lastError = await failureFromResponse('host', res);
                return null;
            }
            this.lastError = null;
            return await res.json() as { id: string };
        } catch (err) {
            console.warn('[SessionClient] createRoom failed', err);
            this.lastError = SERVER_UNREACHABLE;
            return null;
        }
    }

    async listPublicRooms(): Promise<RoomSummary[]> {
        try {
            const res = await fetch(`${this.baseUrl}/rooms`);
            if (!res.ok) {
                this.roomListError = await failureFromResponse('rooms', res);
                return [];
            }
            const body = await res.json() as { rooms?: RoomSummary[] };
            this.roomListError = null;
            return Array.isArray(body.rooms) ? body.rooms : [];
        } catch (err) {
            console.warn('[SessionClient] listPublicRooms failed', err);
            this.roomListError = SERVER_UNREACHABLE;
            return [];
        }
    }

    /**
     * Fetch a room and say WHY when it cannot be fetched: only a 404 means
     * the room no longer exists. A failed request, a rate-limit answer or a
     * server error means "could not ask", and must not be read as "gone".
     */
    async lookupRoom(roomId: string): Promise<RoomLookup> {
        try {
            const res = await fetch(`${this.baseUrl}/rooms/${encodeURIComponent(roomId)}`);
            if (res.status === 404) return { status: 'gone' };
            if (!res.ok) return { status: 'unreachable' };
            return { status: 'ok', room: await res.json() as RoomSummary };
        } catch (err) {
            console.warn('[SessionClient] lookupRoom failed', err);
            return { status: 'unreachable' };
        }
    }

    async getRoom(roomId: string): Promise<RoomSummary | null> {
        const lookup = await this.lookupRoom(roomId);
        return lookup.status === 'ok' ? lookup.room : null;
    }

    async joinRoom(roomId: string): Promise<{ ok: true } | null> {
        try {
            const res = await fetch(`${this.baseUrl}/rooms/${encodeURIComponent(roomId)}/join`, {
                method: 'POST',
                headers: await this.sessionHeaders({ 'content-type': 'application/json' }),
                body: JSON.stringify({ sessionId: this.sessionId }),
            });
            if (!res.ok) {
                this.lastError = await failureFromResponse('join', res);
                return null;
            }
            this.lastError = null;
            return { ok: true };
        } catch (err) {
            console.warn('[SessionClient] joinRoom failed', err);
            this.lastError = SERVER_UNREACHABLE;
            return null;
        }
    }

    async leaveRoom(roomId: string): Promise<void> {
        try {
            await fetch(`${this.baseUrl}/rooms/${encodeURIComponent(roomId)}/leave`, {
                method: 'POST',
                headers: await this.sessionHeaders({ 'content-type': 'application/json' }),
                body: JSON.stringify({ sessionId: this.sessionId }),
            });
        } catch (err) {
            console.warn('[SessionClient] leaveRoom failed', err);
        }
    }

    async setRoomTrack(roomId: string, trackId: string): Promise<{ ok: true } | null> {
        try {
            const res = await fetch(`${this.baseUrl}/rooms/${encodeURIComponent(roomId)}/track`, {
                method: 'POST',
                headers: await this.sessionHeaders({ 'content-type': 'application/json' }),
                body: JSON.stringify({ sessionId: this.sessionId, trackId }),
            });
            if (!res.ok) return null;
            return { ok: true };
        } catch (err) {
            console.warn('[SessionClient] setRoomTrack failed', err);
            return null;
        }
    }

    // --- E54.1 — room settings ---

    async updateRoomSettings(roomId: string, patch: {
        name?: string; isPublic?: boolean; raceDurationMs?: number;
        carPolicy?: string; maxPlayers?: number;
    }): Promise<{ ok: true } | { ok: false; reason: string }> {
        try {
            const res = await fetch(`${this.baseUrl}/rooms/${encodeURIComponent(roomId)}/settings`, {
                method: 'POST',
                headers: await this.sessionHeaders({ 'content-type': 'application/json' }),
                body: JSON.stringify({ sessionId: this.sessionId, ...patch }),
            });
            if (!res.ok) {
                let reason = `HTTP ${res.status}`;
                try { reason = ((await res.json()) as any).reason ?? reason; } catch { /* keep status */ }
                return { ok: false, reason };
            }
            return { ok: true };
        } catch (err) {
            console.warn('[SessionClient] updateRoomSettings failed', err);
            return { ok: false, reason: 'network error' };
        }
    }

    // --- E53.2 — race helpers ---

    async startRace(roomId: string, durationMs?: number): Promise<{ ok: true } | null> {
        try {
            const res = await fetch(`${this.baseUrl}/rooms/${encodeURIComponent(roomId)}/race/start`, {
                method: 'POST',
                headers: await this.sessionHeaders({ 'content-type': 'application/json' }),
                body: JSON.stringify({ sessionId: this.sessionId, durationMs }),
            });
            if (!res.ok) {
                this.lastError = await failureFromResponse('start', res);
                return null;
            }
            this.lastError = null;
            return { ok: true };
        } catch (err) {
            console.warn('[SessionClient] startRace failed', err);
            this.lastError = SERVER_UNREACHABLE;
            return null;
        }
    }

    async abortRace(roomId: string): Promise<{ ok: true } | null> {
        try {
            const res = await fetch(`${this.baseUrl}/rooms/${encodeURIComponent(roomId)}/race/abort`, {
                method: 'POST',
                headers: await this.sessionHeaders({ 'content-type': 'application/json' }),
                body: JSON.stringify({ sessionId: this.sessionId }),
            });
            if (!res.ok) return null;
            return { ok: true };
        } catch (err) {
            console.warn('[SessionClient] abortRace failed', err);
            return null;
        }
    }

    /**
     * Beacon-style save for the page-unload path. `navigator.sendBeacon`
     * is the only API that reliably fires during `visibilitychange ==
     * "hidden"` / `pagehide` because regular fetch may be cancelled.
     * Returns true if the beacon was accepted by the browser.
     */
    saveBeacon(patch: SessionUpdate): boolean {
        try {
            const nav = typeof navigator !== 'undefined' ? navigator : null;
            if (!nav?.sendBeacon) return false;
            // E60.2 — a beacon cannot set headers; the key rides in the body.
            const sessionKey = this.knownKey ?? peekSessionKey(this.sessionId);
            const body = sessionKey ? { ...patch, sessionKey } : patch;
            const blob = new Blob([JSON.stringify(body)], { type: 'application/json' });
            return nav.sendBeacon(`${this.baseUrl}/session/${this.sessionId}`, blob);
        } catch {
            return false;
        }
    }
}
