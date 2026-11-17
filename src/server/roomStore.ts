/**
 * E31.1 — multiplayer room registry.
 *
 * E54.2 — rooms survive server restarts when a RoomPersistenceAdapter
 * is attached (sqlite in production; deploys/pm2 reloads no longer
 * erase every lobby). Members re-attach through the E52.2 reconnect
 * path. Each room has a single host sessionId.
 *
 * Caps (mirroring P090's defensive style):
 *   - name ≤ 60 chars
 *   - per-room participants ≤ 16 (settings.maxPlayers within that)
 *   - total live rooms ≤ 50
 */

const ROOM_LIMITS = {
    nameMax: 60,
    participantsMax: 16,
    totalRoomsMax: 50,
};

// E54.1 — host-editable room settings. raceDurationMs bounds mirror the
// RaceMachine clamp; maxPlayers is bounded by the global participants
// cap. carPolicy: 'any' | 'fixed:<carType>' (enforced client-side in
// E55; the server records + distributes it).
export const ROOM_SETTINGS_BOUNDS = {
    raceDurationMinMs: 10_000,
    raceDurationMaxMs: 600_000,
    maxPlayersMin: 2,
    maxPlayersMax: ROOM_LIMITS.participantsMax,
};

export interface RoomSettings {
    raceDurationMs: number;
    carPolicy: string;
    maxPlayers: number;
}

export const DEFAULT_ROOM_SETTINGS: RoomSettings = {
    raceDurationMs: 180_000,
    carPolicy: 'any',
    maxPlayers: 8,
};

export interface RoomSettingsPatch {
    name?: string;
    isPublic?: boolean;
    raceDurationMs?: number;
    carPolicy?: string;
    maxPlayers?: number;
}

export interface RoomState {
    id: string;
    name: string;
    hostSessionId: string;
    currentTrackId: string;
    isPublic: boolean;
    createdAt: number;
    participants: Set<string>;
    settings: RoomSettings;
}

export interface RoomSummary {
    id: string;
    name: string;
    hostSessionId: string;
    hostName: string;
    currentTrackId: string;
    participantCount: number;
    createdAt: number;
    isPublic: boolean;
    settings: RoomSettings;
}

export interface RoomCreateInput {
    name: string;
    hostSessionId: string;
    currentTrackId?: string;
    isPublic?: boolean;
}

export type RoomError =
    | { ok: false; code: 'invalid-input'; reason: string }
    | { ok: false; code: 'not-found'; reason: string }
    | { ok: false; code: 'forbidden'; reason: string }
    | { ok: false; code: 'capacity'; reason: string };

function newRoomId(): string {
    // 12-char base36 — collision-free for ≤ 50 live rooms.
    return Math.random().toString(36).slice(2, 8)
        + Math.random().toString(36).slice(2, 8);
}

/**
 * E54.2 — optional persistence hooks. The sqlite implementation lives
 * in roomPersistence.ts; the store stays testable in-memory without it.
 */
export interface RoomPersistenceAdapter {
    save(room: RoomState): void;
    remove(id: string): void;
    loadAll(): RoomState[];
}

export class RoomStore {
    private rooms = new Map<string, RoomState>();

    /**
     * `lookupHostName` joins host sessionIds to display names. Pass an
     * implementation that reads from `SessionStore.getNameForSession` at
     * server wire-up time.
     */
    constructor(
        private lookupHostName: (sessionId: string) => string,
        private persistence?: RoomPersistenceAdapter,
    ) {
        if (persistence) {
            for (const room of persistence.loadAll()) {
                // Defensive defaults for rows written before a field existed.
                room.settings = { ...DEFAULT_ROOM_SETTINGS, ...(room.settings ?? {}) };
                this.rooms.set(room.id, room);
            }
        }
    }

    private persist(room: RoomState): void {
        this.persistence?.save(room);
    }

    private unpersist(id: string): void {
        this.persistence?.remove(id);
    }

    create(input: RoomCreateInput): { ok: true; room: RoomState } | RoomError {
        if (typeof input.name !== 'string' || input.name.length === 0 || input.name.length > ROOM_LIMITS.nameMax) {
            return { ok: false, code: 'invalid-input', reason: `name length must be 1..${ROOM_LIMITS.nameMax}` };
        }
        if (typeof input.hostSessionId !== 'string' || input.hostSessionId.length === 0) {
            return { ok: false, code: 'invalid-input', reason: 'hostSessionId required' };
        }
        if (this.rooms.size >= ROOM_LIMITS.totalRoomsMax) {
            return { ok: false, code: 'capacity', reason: `at room cap (${ROOM_LIMITS.totalRoomsMax})` };
        }
        const id = newRoomId();
        const room: RoomState = {
            id,
            name: input.name,
            hostSessionId: input.hostSessionId,
            currentTrackId: input.currentTrackId ?? '',
            isPublic: input.isPublic !== false, // default true
            createdAt: Date.now(),
            participants: new Set([input.hostSessionId]),
            settings: { ...DEFAULT_ROOM_SETTINGS },
        };
        this.rooms.set(id, room);
        this.persist(room);
        return { ok: true, room };
    }

    /**
     * E54.1 — host-only settings update. Every present field is
     * validated; the first violation rejects the whole patch with a
     * client-surfaceable reason. Lowering maxPlayers below the current
     * participant count kicks nobody — it only blocks NEW joins.
     */
    updateSettings(roomId: string, sessionId: string, patch: RoomSettingsPatch): { ok: true; room: RoomState } | RoomError {
        const room = this.rooms.get(roomId);
        if (!room) return { ok: false, code: 'not-found', reason: 'room not found' };
        if (room.hostSessionId !== sessionId) {
            return { ok: false, code: 'forbidden', reason: 'only the host can change settings' };
        }
        const B = ROOM_SETTINGS_BOUNDS;
        if (patch.name !== undefined) {
            if (typeof patch.name !== 'string' || patch.name.length === 0 || patch.name.length > ROOM_LIMITS.nameMax) {
                return { ok: false, code: 'invalid-input', reason: `name length must be 1..${ROOM_LIMITS.nameMax}` };
            }
        }
        if (patch.isPublic !== undefined && typeof patch.isPublic !== 'boolean') {
            return { ok: false, code: 'invalid-input', reason: 'isPublic must be boolean' };
        }
        if (patch.raceDurationMs !== undefined) {
            const d = patch.raceDurationMs;
            if (typeof d !== 'number' || !Number.isFinite(d) || d < B.raceDurationMinMs || d > B.raceDurationMaxMs) {
                return { ok: false, code: 'invalid-input', reason: `raceDurationMs must be ${B.raceDurationMinMs}..${B.raceDurationMaxMs}` };
            }
        }
        if (patch.carPolicy !== undefined) {
            const ok = patch.carPolicy === 'any' || /^fixed:[A-Za-z0-9_-]{1,40}$/.test(patch.carPolicy);
            if (!ok) {
                return { ok: false, code: 'invalid-input', reason: "carPolicy must be 'any' or 'fixed:<carType>'" };
            }
        }
        if (patch.maxPlayers !== undefined) {
            const m = patch.maxPlayers;
            if (typeof m !== 'number' || !Number.isInteger(m) || m < B.maxPlayersMin || m > B.maxPlayersMax) {
                return { ok: false, code: 'invalid-input', reason: `maxPlayers must be ${B.maxPlayersMin}..${B.maxPlayersMax}` };
            }
        }
        if (patch.name !== undefined) room.name = patch.name;
        if (patch.isPublic !== undefined) room.isPublic = patch.isPublic;
        if (patch.raceDurationMs !== undefined) room.settings.raceDurationMs = patch.raceDurationMs;
        if (patch.carPolicy !== undefined) room.settings.carPolicy = patch.carPolicy;
        if (patch.maxPlayers !== undefined) room.settings.maxPlayers = patch.maxPlayers;
        this.persist(room);
        return { ok: true, room };
    }

    get(id: string): RoomState | null {
        return this.rooms.get(id) ?? null;
    }

    /** E60.4 — every live room, public or not (presence sweep). */
    all(): RoomState[] {
        return [...this.rooms.values()];
    }

    /**
     * All PUBLIC rooms. E54.3 — fullest rooms first (a browser wants
     * "where the players are"), newest as the tiebreak.
     */
    listPublic(): RoomSummary[] {
        const list: RoomSummary[] = [];
        for (const r of this.rooms.values()) {
            if (!r.isPublic) continue;
            list.push(this.toSummary(r));
        }
        list.sort((a, b) => (b.participantCount - a.participantCount) || (b.createdAt - a.createdAt));
        return list;
    }

    join(roomId: string, sessionId: string): { ok: true; room: RoomState } | RoomError {
        const room = this.rooms.get(roomId);
        if (!room) return { ok: false, code: 'not-found', reason: 'room not found' };
        if (typeof sessionId !== 'string' || sessionId.length === 0) {
            return { ok: false, code: 'invalid-input', reason: 'sessionId required' };
        }
        if (room.participants.has(sessionId)) {
            return { ok: true, room };
        }
        // E54.1 — the room's own maxPlayers governs (≤ the global cap).
        const cap = Math.min(room.settings.maxPlayers, ROOM_LIMITS.participantsMax);
        if (room.participants.size >= cap) {
            return { ok: false, code: 'capacity', reason: `room full (${cap})` };
        }
        room.participants.add(sessionId);
        this.persist(room);
        return { ok: true, room };
    }

    /**
     * E54.4 — leaving. `deleted` is true only when the LAST member
     * left. A departing host hands the room to the longest-present
     * remaining member (JS Sets iterate in insertion order, so the
     * first non-host entry IS the earliest joiner — deterministic, and
     * the order survives persistence since it's stored as an array).
     * A playtest room no longer dies because the host's phone locked.
     */
    leave(roomId: string, sessionId: string): { ok: true; deleted: boolean; newHostSessionId?: string } | RoomError {
        const room = this.rooms.get(roomId);
        if (!room) return { ok: false, code: 'not-found', reason: 'room not found' };
        room.participants.delete(sessionId);

        if (room.participants.size === 0) {
            this.rooms.delete(roomId);
            this.unpersist(roomId);
            return { ok: true, deleted: true };
        }

        if (room.hostSessionId === sessionId) {
            const nextHost = room.participants.values().next().value as string;
            room.hostSessionId = nextHost;
            this.persist(room);
            return { ok: true, deleted: false, newHostSessionId: nextHost };
        }

        this.persist(room);
        return { ok: true, deleted: false };
    }

    setTrack(roomId: string, sessionId: string, trackId: string): { ok: true; room: RoomState } | RoomError {
        const room = this.rooms.get(roomId);
        if (!room) return { ok: false, code: 'not-found', reason: 'room not found' };
        if (room.hostSessionId !== sessionId) {
            return { ok: false, code: 'forbidden', reason: 'only the host can change the track' };
        }
        if (typeof trackId !== 'string' || trackId.length === 0 || trackId.length > 80) {
            return { ok: false, code: 'invalid-input', reason: 'trackId required (1..80 chars)' };
        }
        room.currentTrackId = trackId;
        this.persist(room);
        return { ok: true, room };
    }

    toSummary(r: RoomState): RoomSummary {
        return {
            id: r.id,
            name: r.name,
            hostSessionId: r.hostSessionId,
            hostName: this.lookupHostName(r.hostSessionId),
            currentTrackId: r.currentTrackId,
            participantCount: r.participants.size,
            createdAt: r.createdAt,
            isPublic: r.isPublic,
            settings: { ...r.settings },
        };
    }

    /** Test helper: drop everything. */
    __reset(): void {
        this.rooms.clear();
    }
}
