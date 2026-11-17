/**
 * E31.4 — client-side multiplayer room state.
 *
 * Lifecycle:
 *  - default: temp session. `currentRoomId` === local sessionId, `isHost`
 *    is false. The server's broadcast filter (E31.2) drops anything
 *    that would otherwise leak from peers on the same trackId.
 *  - host: `host(name)` creates a room, the controller flips
 *    `isHost = true` and starts polling /rooms/:id every 5 s.
 *  - join: `join(roomId)` joins an existing room.
 *  - leave: `leave()` returns to a fresh temp session.
 *
 * Polling does two jobs:
 *   1. detect host-led track changes → emit 'mp:roomTrackChanged' so
 *      Game.loadTrack picks up the new track.
 *   2. detect the host leaving (room 404s) → revert to temp.
 */

import { SessionClient, RoomSummary } from './SessionClient';
import type { RoomEventMessage } from './RoomEventMessage';

// E52.3 — room changes arrive as ws pushes now; the poll is only a
// safety backstop (missed push during a reconnect gap, server bug).
const POLL_INTERVAL_MS = 30_000;

export interface RoomEvents {
    onTrackChanged?: (trackId: string) => void;
    onLeftRoom?: () => void;
    onUpdated?: (summary: RoomSummary | null) => void;
}

export class RoomController {
    private currentRoom: RoomSummary | null = null;
    private isHostFlag = false;
    private pollTimer: number | null = null;
    // P115 — single in-flight guard so a double-tapped Host/Join can't
    // fire two parallel HTTP round-trips + parallel onTrackChanged →
    // parallel loadTrack chains (the latter is the suspect for the
    // iOS "page repeatedly crashed" after a second Join tap).
    private inflight: Promise<unknown> | null = null;

    constructor(
        private client: SessionClient,
        private localSessionId: string,
        private events: RoomEvents = {},
    ) {}

    /** Either the joined room's id or the local sessionId (= temp session). */
    get currentRoomId(): string {
        return this.currentRoom?.id ?? this.localSessionId;
    }

    get isHost(): boolean {
        return this.isHostFlag;
    }

    /** Snapshot of the current room (null when in a temp session). */
    get room(): RoomSummary | null {
        return this.currentRoom;
    }

    async host(name: string, currentTrackId?: string): Promise<{ id: string } | null> {
        if (this.inflight) return (await this.inflight) as { id: string } | null;
        const promise = (async () => {
            const created = await this.client.createRoom({ name, currentTrackId, isPublic: true });
            if (!created) return null;
            this.isHostFlag = true;
            const fresh = await this.client.getRoom(created.id);
            if (fresh) {
                this.currentRoom = fresh;
                this.events.onUpdated?.(fresh);
            }
            this.startPolling();
            return created;
        })();
        this.inflight = promise;
        try { return await promise; } finally { this.inflight = null; }
    }

    async join(roomId: string): Promise<{ ok: true } | null> {
        if (this.inflight) return (await this.inflight) as { ok: true } | null;
        const promise = (async () => {
            // E54.4 — leave the current room first: switching rooms used
            // to leave a zombie membership behind server-side, which the
            // migration logic could then promote to host.
            const prev = this.currentRoom?.id;
            if (prev && prev !== roomId) {
                await this.client.leaveRoom(prev);
                this.currentRoom = null;
                this.isHostFlag = false;
            }
            const result = await this.client.joinRoom(roomId);
            if (!result) return null;
            this.isHostFlag = false;
            const fresh = await this.client.getRoom(roomId);
            if (fresh) {
                this.currentRoom = fresh;
                this.events.onUpdated?.(fresh);
                if (fresh.currentTrackId) this.events.onTrackChanged?.(fresh.currentTrackId);
            }
            this.startPolling();
            return { ok: true } as const;
        })();
        this.inflight = promise;
        try { return await promise; } finally { this.inflight = null; }
    }

    async leave(): Promise<void> {
        const id = this.currentRoom?.id;
        if (id) await this.client.leaveRoom(id);
        this.resetToTemp();
    }

    /**
     * E60.4 — after a reconnect: the server lets go of members whose
     * connection was gone for too long, so take the seat again (joining
     * is harmless when it was never lost). If the room no longer exists
     * or has no seat left, fall back to the private session.
     */
    async reclaimSeat(): Promise<void> {
        const roomId = this.currentRoom?.id;
        if (!roomId) return;
        const joined = await this.client.joinRoom(roomId);
        const lookup = await this.client.lookupRoom(roomId);
        if (!this.currentRoom || this.currentRoom.id !== roomId) return; // left or switched meanwhile
        if (lookup.status === 'unreachable') return; // keep the seat; the next reconnect asks again
        if (lookup.status === 'gone' || !joined) {
            this.resetToTemp();
            this.events.onLeftRoom?.();
            return;
        }
        const prevTrackId = this.currentRoom.currentTrackId;
        this.currentRoom = lookup.room;
        this.isHostFlag = lookup.room.hostSessionId === this.localSessionId;
        this.events.onUpdated?.(lookup.room);
        if (lookup.room.currentTrackId && lookup.room.currentTrackId !== prevTrackId && !this.isHostFlag) {
            this.events.onTrackChanged?.(lookup.room.currentTrackId);
        }
    }

    async setTrack(trackId: string): Promise<{ ok: true } | null> {
        if (!this.currentRoom || !this.isHostFlag) return null;
        const result = await this.client.setRoomTrack(this.currentRoom.id, trackId);
        if (!result) return null;
        this.currentRoom = { ...this.currentRoom, currentTrackId: trackId };
        this.events.onUpdated?.(this.currentRoom);
        return result;
    }

    /**
     * E52.3 — apply a server-pushed room event. Replaces the fast poll
     * as the primary update mechanism. Events for other rooms (or while
     * in a temp session) are ignored — the server only pushes to
     * members, but a stale frame can arrive right after leave().
     */
    applyPushedEvent(evt: RoomEventMessage): void {
        if (!this.currentRoom || evt.roomId !== this.currentRoom.id) return;

        if (evt.type === 'room-closed') {
            this.resetToTemp();
            this.events.onLeftRoom?.();
            return;
        }

        if (!evt.room) return;
        const prevTrackId = this.currentRoom.currentTrackId;
        this.currentRoom = evt.room;
        // E54.4 — host migration: every pushed summary re-derives the
        // host flag, so a promoted member gains host affordances live.
        this.isHostFlag = evt.room.hostSessionId === this.localSessionId;
        this.events.onUpdated?.(evt.room);
        if (evt.room.currentTrackId
            && evt.room.currentTrackId !== prevTrackId
            && !this.isHostFlag) {
            this.events.onTrackChanged?.(evt.room.currentTrackId);
        }
    }

    private startPolling(): void {
        this.stopPolling();
        if (typeof window === 'undefined') return;
        this.pollTimer = window.setInterval(() => { void this.pollOnce(); }, POLL_INTERVAL_MS);
    }

    private stopPolling(): void {
        if (this.pollTimer !== null && typeof window !== 'undefined') {
            window.clearInterval(this.pollTimer);
        }
        this.pollTimer = null;
    }

    private async pollOnce(): Promise<void> {
        if (!this.currentRoom) { this.stopPolling(); return; }
        const polledId = this.currentRoom.id;
        const lookup = await this.client.lookupRoom(polledId);
        // The player may have left or switched rooms while we were asking.
        if (!this.currentRoom || this.currentRoom.id !== polledId) return;
        // A network blip, a rate-limit answer or a server error is not
        // "the room is gone": keep the seat and ask again next time.
        if (lookup.status === 'unreachable') return;
        if (lookup.status === 'gone') {
            // Room is gone (host left). Revert to temp session.
            this.resetToTemp();
            this.events.onLeftRoom?.();
            return;
        }
        const fresh = lookup.room;
        const trackChanged = fresh.currentTrackId !== this.currentRoom.currentTrackId;
        this.currentRoom = fresh;
        this.events.onUpdated?.(fresh);
        if (trackChanged && !this.isHostFlag && fresh.currentTrackId) {
            this.events.onTrackChanged?.(fresh.currentTrackId);
        }
    }

    private resetToTemp(): void {
        this.stopPolling();
        this.currentRoom = null;
        this.isHostFlag = false;
        this.events.onUpdated?.(null);
    }
}
