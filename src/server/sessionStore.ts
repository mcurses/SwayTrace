/**
 * E28.1 — SQLite-backed session store.
 *
 * Reload-survives-reload: the client persists a per-tab identity in
 * sessionStorage and POSTs session updates / best-lap upserts here. On
 * fresh load the client fetches the snapshot back and the page boots
 * into the same state.
 *
 * Two tables: `sessions` (the lightweight session row) and `best_laps`
 * (one row per session × track). Best laps are accepted only when
 * strictly better than the stored one — the server is the gatekeeper
 * so a slow client can't clobber a faster ghost.
 *
 * Synchronous (better-sqlite3) — fine for our scale, no locking needed
 * because Node's event loop serialises all callers.
 */

import Database from 'better-sqlite3';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

function hashKey(key: string): string {
    return createHash('sha256').update(key).digest('hex');
}

export interface LastPose {
    x: number;
    y: number;
    angle: number;
    layer: number;
}

export interface SessionRow {
    id: string;
    trackId: string | null;
    carType: string | null;
    name: string | null;
    lastPose: LastPose | null;
    updatedAt: number;
}

export interface BestLapRow {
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
    bestLaps: BestLapRow[];
    updatedAt: number;
}

export interface SessionUpdate {
    trackId?: string;
    carType?: string;
    name?: string;
    lastPose?: LastPose;
}

export class SessionStore {
    private db: Database.Database;

    constructor(filename: string) {
        this.db = new Database(filename);
        this.db.pragma('journal_mode = WAL');
        this.db.exec(`
            CREATE TABLE IF NOT EXISTS sessions (
                id TEXT PRIMARY KEY,
                trackId TEXT,
                carType TEXT,
                lastX REAL,
                lastY REAL,
                lastAngle REAL,
                lastLayer INTEGER,
                name TEXT,
                updatedAt INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS best_laps (
                sessionId TEXT NOT NULL,
                trackId TEXT NOT NULL,
                bestMs INTEGER NOT NULL,
                pathJson TEXT NOT NULL,
                ghostFramesJson TEXT NOT NULL,
                updatedAt INTEGER NOT NULL,
                carType TEXT NOT NULL DEFAULT 'unknown',
                PRIMARY KEY (sessionId, trackId)
            );
        `);
        // E55.2 — migrate pre-E55 databases: add the carType column,
        // existing rows become 'unknown' (visible under the All filter
        // only). PRAGMA check keeps the migration idempotent.
        const lapCols = this.db.pragma('table_info(best_laps)') as Array<{ name: string }>;
        if (!lapCols.some((c) => c.name === 'carType')) {
            this.db.exec("ALTER TABLE best_laps ADD COLUMN carType TEXT NOT NULL DEFAULT 'unknown'");
        }
        // E60.2 — the session key: only its hash is stored.
        const sessionCols = this.db.pragma('table_info(sessions)') as Array<{ name: string }>;
        if (!sessionCols.some((c) => c.name === 'keyHash')) {
            this.db.exec('ALTER TABLE sessions ADD COLUMN keyHash TEXT');
        }
    }

    /**
     * E60.2 — issue the secret key for a session id, once. The id is
     * public (it travels in every position frame); the key is what
     * proves a caller owns it. Returns null when the id already has a
     * key — the caller must present that one instead.
     */
    claimKey(id: string, now: number): string | null {
        const row = this.db.prepare('SELECT keyHash FROM sessions WHERE id = ?')
            .get(id) as { keyHash: string | null } | undefined;
        if (row?.keyHash) return null;
        const key = randomBytes(24).toString('base64url');
        if (row) {
            this.db.prepare('UPDATE sessions SET keyHash = ? WHERE id = ?').run(hashKey(key), id);
        } else {
            this.db.prepare('INSERT INTO sessions (id, updatedAt, keyHash) VALUES (?, ?, ?)')
                .run(id, now, hashKey(key));
        }
        return key;
    }

    /** E60.2 — true only when the id has a key and `key` is it. */
    verifyKey(id: string, key: unknown): boolean {
        if (typeof key !== 'string' || key.length === 0 || key.length > 200) return false;
        const row = this.db.prepare('SELECT keyHash FROM sessions WHERE id = ?')
            .get(id) as { keyHash: string | null } | undefined;
        if (!row?.keyHash) return false;
        const a = Buffer.from(hashKey(key));
        const b = Buffer.from(row.keyHash);
        return a.length === b.length && timingSafeEqual(a, b);
    }

    getSnapshot(id: string): SessionSnapshot | null {
        const row = this.db.prepare(
            'SELECT id, trackId, carType, name, lastX, lastY, lastAngle, lastLayer, updatedAt FROM sessions WHERE id = ?',
        ).get(id) as {
            id: string;
            trackId: string | null;
            carType: string | null;
            name: string | null;
            lastX: number | null;
            lastY: number | null;
            lastAngle: number | null;
            lastLayer: number | null;
            updatedAt: number;
        } | undefined;
        if (!row) return null;
        const lapRows = this.db.prepare(
            'SELECT trackId, bestMs, pathJson, ghostFramesJson, updatedAt FROM best_laps WHERE sessionId = ?',
        ).all(id) as Array<{
            trackId: string;
            bestMs: number;
            pathJson: string;
            ghostFramesJson: string;
            updatedAt: number;
        }>;
        const bestLaps: BestLapRow[] = lapRows.map((r) => ({
            trackId: r.trackId,
            bestMs: r.bestMs,
            pathDownsampled: JSON.parse(r.pathJson),
            ghostFrames: JSON.parse(r.ghostFramesJson),
            updatedAt: r.updatedAt,
        }));
        const hasPose = row.lastX !== null && row.lastY !== null
            && row.lastAngle !== null && row.lastLayer !== null;
        return {
            id: row.id,
            trackId: row.trackId,
            carType: row.carType,
            name: row.name,
            lastPose: hasPose ? {
                x: row.lastX!, y: row.lastY!,
                angle: row.lastAngle!, layer: row.lastLayer!,
            } : null,
            bestLaps,
            updatedAt: row.updatedAt,
        };
    }

    upsertSession(id: string, patch: SessionUpdate, now: number): void {
        const existing = this.db.prepare(
            'SELECT trackId, carType, name, lastX, lastY, lastAngle, lastLayer FROM sessions WHERE id = ?',
        ).get(id) as {
            trackId: string | null;
            carType: string | null;
            name: string | null;
            lastX: number | null;
            lastY: number | null;
            lastAngle: number | null;
            lastLayer: number | null;
        } | undefined;
        const trackId = patch.trackId ?? existing?.trackId ?? null;
        const carType = patch.carType ?? existing?.carType ?? null;
        const name = patch.name ?? existing?.name ?? null;
        const pose = patch.lastPose ?? (existing && existing.lastX !== null ? {
            x: existing.lastX!, y: existing.lastY!,
            angle: existing.lastAngle!, layer: existing.lastLayer!,
        } : null);
        this.db.prepare(`
            INSERT INTO sessions (id, trackId, carType, lastX, lastY, lastAngle, lastLayer, name, updatedAt)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
                trackId = excluded.trackId,
                carType = excluded.carType,
                lastX = excluded.lastX,
                lastY = excluded.lastY,
                lastAngle = excluded.lastAngle,
                lastLayer = excluded.lastLayer,
                name = excluded.name,
                updatedAt = excluded.updatedAt
        `).run(
            id, trackId, carType,
            pose ? pose.x : null,
            pose ? pose.y : null,
            pose ? pose.angle : null,
            pose ? pose.layer : null,
            name, now,
        );
    }

    /**
     * Returns true if the upsert was accepted (new best). Returns false
     * if `bestMs` is not strictly better than the stored one. Either
     * way the call is side-effect-free on rejection.
     */
    upsertBestLap(
        sessionId: string,
        lap: { trackId: string; bestMs: number; pathDownsampled: Array<[number, number]>; ghostFrames: unknown[]; carType?: string },
        now: number,
    ): boolean {
        const existing = this.db.prepare(
            'SELECT bestMs FROM best_laps WHERE sessionId = ? AND trackId = ?',
        ).get(sessionId, lap.trackId) as { bestMs: number } | undefined;
        if (existing && lap.bestMs >= existing.bestMs) return false;
        this.db.prepare(`
            INSERT INTO best_laps (sessionId, trackId, bestMs, pathJson, ghostFramesJson, updatedAt, carType)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(sessionId, trackId) DO UPDATE SET
                bestMs = excluded.bestMs,
                pathJson = excluded.pathJson,
                ghostFramesJson = excluded.ghostFramesJson,
                updatedAt = excluded.updatedAt,
                carType = excluded.carType
        `).run(
            sessionId, lap.trackId, lap.bestMs,
            JSON.stringify(lap.pathDownsampled),
            JSON.stringify(lap.ghostFrames),
            now,
            lap.carType || 'unknown',
        );
        return true;
    }

    /**
     * E30.1 — look up the display name for a session id. Returns ''
     * when the session is unknown or the name field is empty.
     */
    getNameForSession(sessionId: string): string {
        const row = this.db.prepare(
            'SELECT name FROM sessions WHERE id = ?',
        ).get(sessionId) as { name: string | null } | undefined;
        return row?.name ?? '';
    }

    /**
     * E29.5 — top-N best laps across all sessions for a given track.
     * Joins onto sessions.name so the leaderboard shows player names
     * instead of opaque sessionIds.
     */
    topLapsForTrack(trackId: string, limit: number, carType?: string): Array<{
        sessionId: string;
        playerName: string;
        bestMs: number;
        updatedAt: number;
        carType: string;
    }> {
        // E55.2 — optional per-car filter; rows always carry carType so
        // the UI can label mixed (All) leaderboards.
        const carFilter = carType ? 'AND bl.carType = ?' : '';
        const params: unknown[] = [trackId];
        if (carType) params.push(carType);
        params.push(Math.max(1, Math.min(100, limit)));
        const rows = this.db.prepare(`
            SELECT bl.sessionId AS sessionId,
                   COALESCE(s.name, '') AS playerName,
                   bl.bestMs AS bestMs,
                   bl.updatedAt AS updatedAt,
                   bl.carType AS carType
            FROM best_laps bl
            LEFT JOIN sessions s ON s.id = bl.sessionId
            WHERE bl.trackId = ? ${carFilter}
            ORDER BY bl.bestMs ASC
            LIMIT ?
        `).all(...params) as Array<{
            sessionId: string;
            playerName: string;
            bestMs: number;
            updatedAt: number;
            carType: string;
        }>;
        return rows;
    }

    close(): void {
        this.db.close();
    }
}
