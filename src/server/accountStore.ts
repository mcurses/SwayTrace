/**
 * E56.1/56.2/56.3 — sqlite-backed accounts, upload quota log, and
 * track reports. Same better-sqlite3 pattern as SessionStore.
 *
 * Accounts exist ONLY for uploading/moderation — anonymous play stays
 * first-class. One row per (provider, providerUserId); display name +
 * avatar refresh on every login.
 */

import Database from 'better-sqlite3';
import { randomBytes } from 'node:crypto';

export interface AccountRow {
    id: string;
    provider: string;
    providerUserId: string;
    displayName: string;
    avatarUrl: string;
    createdAt: number;
    bannedAt: number | null;
}

export class AccountStore {
    private db: Database.Database;

    constructor(filename: string) {
        this.db = new Database(filename);
        this.db.pragma('journal_mode = WAL');
        this.db.exec(`
            CREATE TABLE IF NOT EXISTS accounts (
                id TEXT PRIMARY KEY,
                provider TEXT NOT NULL,
                providerUserId TEXT NOT NULL,
                displayName TEXT NOT NULL,
                avatarUrl TEXT NOT NULL DEFAULT '',
                createdAt INTEGER NOT NULL,
                bannedAt INTEGER,
                UNIQUE (provider, providerUserId)
            );
            CREATE TABLE IF NOT EXISTS uploads (
                accountId TEXT NOT NULL,
                trackId TEXT NOT NULL,
                at INTEGER NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_uploads_account_at ON uploads (accountId, at);
            CREATE TABLE IF NOT EXISTS reports (
                trackId TEXT NOT NULL,
                accountId TEXT NOT NULL,
                at INTEGER NOT NULL,
                PRIMARY KEY (trackId, accountId)
            );
        `);
    }

    /** Login upsert: refreshes name/avatar, preserves id + ban state. */
    upsertOAuthAccount(
        provider: string, providerUserId: string,
        displayName: string, avatarUrl: string, now: number,
        opts: { keepExistingName?: boolean } = {},
    ): AccountRow {
        const existing = this.db.prepare(
            'SELECT id FROM accounts WHERE provider = ? AND providerUserId = ?',
        ).get(provider, providerUserId) as { id: string } | undefined;
        if (existing) {
            // E65.4 — Apple sends the name only on the first sign-in; a later
            // sign-in without one keeps the account's name.
            if (opts.keepExistingName) return this.get(existing.id)!;
            this.db.prepare(
                'UPDATE accounts SET displayName = ?, avatarUrl = ? WHERE id = ?',
            ).run(displayName, avatarUrl, existing.id);
            return this.get(existing.id)!;
        }
        const id = randomBytes(12).toString('hex');
        this.db.prepare(`
            INSERT INTO accounts (id, provider, providerUserId, displayName, avatarUrl, createdAt, bannedAt)
            VALUES (?, ?, ?, ?, ?, ?, NULL)
        `).run(id, provider, providerUserId, displayName, avatarUrl, now);
        return this.get(id)!;
    }

    get(id: string): AccountRow | null {
        const row = this.db.prepare('SELECT * FROM accounts WHERE id = ?').get(id) as AccountRow | undefined;
        return row ?? null;
    }

    ban(id: string, now: number): boolean {
        const res = this.db.prepare('UPDATE accounts SET bannedAt = ? WHERE id = ?').run(now, id);
        return res.changes > 0;
    }

    // --- upload quota (E56.2) ---

    recordUpload(accountId: string, trackId: string, now: number): void {
        this.db.prepare('INSERT INTO uploads (accountId, trackId, at) VALUES (?, ?, ?)').run(accountId, trackId, now);
    }

    countUploadsSince(accountId: string, sinceMs: number): number {
        const row = this.db.prepare(
            'SELECT COUNT(*) AS n FROM uploads WHERE accountId = ? AND at >= ?',
        ).get(accountId, sinceMs) as { n: number };
        return row.n;
    }

    /** ms timestamp of the oldest upload inside the window (for retry-after). */
    oldestUploadSince(accountId: string, sinceMs: number): number | null {
        const row = this.db.prepare(
            'SELECT MIN(at) AS t FROM uploads WHERE accountId = ? AND at >= ?',
        ).get(accountId, sinceMs) as { t: number | null };
        return row.t;
    }

    // --- reports (E56.3) ---

    /** Idempotent per (track, account). Returns the distinct report count. */
    addReport(trackId: string, accountId: string, now: number): number {
        this.db.prepare(
            'INSERT OR IGNORE INTO reports (trackId, accountId, at) VALUES (?, ?, ?)',
        ).run(trackId, accountId, now);
        return this.reportCount(trackId);
    }

    reportCount(trackId: string): number {
        const row = this.db.prepare(
            'SELECT COUNT(*) AS n FROM reports WHERE trackId = ?',
        ).get(trackId) as { n: number };
        return row.n;
    }

    close(): void {
        this.db.close();
    }
}
