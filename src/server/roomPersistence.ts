/**
 * E54.2 — sqlite persistence for multiplayer rooms, so a server restart
 * (deploy, crash, pm2 reload) no longer erases every lobby. Same
 * better-sqlite3 pattern as SessionStore (synchronous; Node's event
 * loop serialises callers).
 *
 * One row per room; the whole RoomState (participants as an array) is
 * a JSON blob — rooms are small and read once at boot, so per-field
 * columns would be pure ceremony.
 */

import Database from 'better-sqlite3';
import type { RoomState } from './roomStore';

interface StoredRoom extends Omit<RoomState, 'participants'> {
    participants: string[];
}

export class RoomPersistence {
    private db: Database.Database;

    constructor(filename: string) {
        this.db = new Database(filename);
        this.db.pragma('journal_mode = WAL');
        this.db.exec(`
            CREATE TABLE IF NOT EXISTS rooms (
                id TEXT PRIMARY KEY,
                data TEXT NOT NULL,
                updatedAt INTEGER NOT NULL
            )
        `);
    }

    save(room: RoomState): void {
        const stored: StoredRoom = { ...room, participants: Array.from(room.participants) };
        this.db.prepare(`
            INSERT INTO rooms (id, data, updatedAt) VALUES (?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET data = excluded.data, updatedAt = excluded.updatedAt
        `).run(room.id, JSON.stringify(stored), Date.now());
    }

    remove(id: string): void {
        this.db.prepare('DELETE FROM rooms WHERE id = ?').run(id);
    }

    loadAll(): RoomState[] {
        const rows = this.db.prepare('SELECT data FROM rooms').all() as Array<{ data: string }>;
        const out: RoomState[] = [];
        for (const row of rows) {
            try {
                const stored = JSON.parse(row.data) as StoredRoom;
                out.push({ ...stored, participants: new Set(stored.participants) });
            } catch {
                // A corrupt row shouldn't take the server down — skip it.
            }
        }
        return out;
    }
}
