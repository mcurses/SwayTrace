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

function defaultBaseUrl(): string {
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
}

export class SessionClient {
    private baseUrl: string;
    private sessionId: string;

    constructor(baseUrl?: string, sessionId?: string) {
        this.baseUrl = (baseUrl ?? defaultBaseUrl()).replace(/\/$/, '');
        this.sessionId = sessionId ?? getSessionId();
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
    async fetchLeaderboard(trackId: string, limit: number = 10): Promise<LeaderboardEntry[]> {
        if (!trackId) return [];
        try {
            const url = `${this.baseUrl}/leaderboard/${encodeURIComponent(trackId)}?limit=${limit}`;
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
            const res = await fetch(`${this.baseUrl}/session/${this.sessionId}`);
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
                headers: { 'content-type': 'application/json' },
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
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify(payload),
            });
            if (!res.ok) return null;
            return await res.json() as { accepted: boolean };
        } catch (err) {
            console.warn('[SessionClient] saveBestLap failed', err);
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
            const blob = new Blob([JSON.stringify(patch)], { type: 'application/json' });
            return nav.sendBeacon(`${this.baseUrl}/session/${this.sessionId}`, blob);
        } catch {
            return false;
        }
    }
}
