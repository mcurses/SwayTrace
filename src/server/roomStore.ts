/**
 * E31.1 — in-memory multiplayer room registry.
 *
 * Rooms are ephemeral (lost on server restart, by design — nobody wants
 * "join Alice's lobby from yesterday"). Each room has a single host
 * sessionId; if the host leaves, the room is destroyed and the joiners'
 * `RoomController` reverts them to their own temp session on the next
 * GET /rooms/:id poll.
 *
 * Caps (mirroring P090's defensive style):
 *   - name ≤ 60 chars
 *   - per-room participants ≤ 16
 *   - total live rooms ≤ 50
 */

const ROOM_LIMITS = {
    nameMax: 60,
    participantsMax: 16,
    totalRoomsMax: 50,
};

export interface RoomState {
    id: string;
    name: string;
    hostSessionId: string;
    currentTrackId: string;
    isPublic: boolean;
    createdAt: number;
    participants: Set<string>;
}

export interface RoomSummary {
    id: string;
    name: string;
    hostSessionId: string;
    hostName: string;
    currentTrackId: string;
    participantCount: number;
    createdAt: number;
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

export class RoomStore {
    private rooms = new Map<string, RoomState>();

    /**
     * `lookupHostName` joins host sessionIds to display names. Pass an
     * implementation that reads from `SessionStore.getNameForSession` at
     * server wire-up time.
     */
    constructor(private lookupHostName: (sessionId: string) => string) {}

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
        };
        this.rooms.set(id, room);
        return { ok: true, room };
    }

    get(id: string): RoomState | null {
        return this.rooms.get(id) ?? null;
    }

    /** All PUBLIC rooms, newest first. Excludes private/unlisted (when we add them later). */
    listPublic(): RoomSummary[] {
        const list: RoomSummary[] = [];
        for (const r of this.rooms.values()) {
            if (!r.isPublic) continue;
            list.push(this.toSummary(r));
        }
        list.sort((a, b) => b.createdAt - a.createdAt);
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
        if (room.participants.size >= ROOM_LIMITS.participantsMax) {
            return { ok: false, code: 'capacity', reason: `room full (${ROOM_LIMITS.participantsMax})` };
        }
        room.participants.add(sessionId);
        return { ok: true, room };
    }

    /**
     * Returns `{ok: true, deleted}` where `deleted` is true if the room
     * vanished as a result (host left).
     */
    leave(roomId: string, sessionId: string): { ok: true; deleted: boolean } | RoomError {
        const room = this.rooms.get(roomId);
        if (!room) return { ok: false, code: 'not-found', reason: 'room not found' };
        // If the host leaves, the room is destroyed regardless of who
        // else is in it (joiners poll and revert to temp on their next
        // tick).
        if (room.hostSessionId === sessionId) {
            this.rooms.delete(roomId);
            return { ok: true, deleted: true };
        }
        room.participants.delete(sessionId);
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
        };
    }

    /** Test helper: drop everything. */
    __reset(): void {
        this.rooms.clear();
    }
}
