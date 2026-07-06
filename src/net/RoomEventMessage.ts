/**
 * E52.3 — room events pushed over the existing websocket as JSON TEXT
 * frames (the protobuf gameplay stream stays binary; pre-E52 clients
 * ignored non-ArrayBuffer messages, so this channel is backward-
 * compatible). This module is the single source of truth for the wire
 * shape on both ends.
 */

import type { RoomSummary } from './SessionClient';

export type RoomEventType =
    | 'member-joined'
    | 'member-left'
    | 'track-changed'
    | 'settings-changed'
    | 'host-changed'
    | 'room-closed';

export interface RoomEventMessage {
    kind: 'room-event';
    type: RoomEventType;
    roomId: string;
    /** Display name of the member that joined/left (when applicable). */
    memberName?: string;
    /** Fresh summary after the change; absent for room-closed. */
    room?: RoomSummary;
}

const TYPES: RoomEventType[] = [
    'member-joined', 'member-left', 'track-changed',
    'settings-changed', 'host-changed', 'room-closed',
];

// E53.2 — race lifecycle pushes share the text channel. The wire type
// mirrors the server RaceMachine snapshot (type-only import keeps the
// client bundle free of server code).
import type { RaceSnapshot } from '../server/raceMachine';

export interface RaceEventMessage {
    kind: 'race-event';
    roomId: string;
    race: RaceSnapshot;
}

function parseAny(text: string): any | null {
    let obj: any;
    try {
        obj = JSON.parse(text);
    } catch {
        return null;
    }
    if (!obj || typeof obj !== 'object') return null;
    return obj;
}

/** Parse a ws text frame; null when it isn't a well-formed room event. */
export function parseRoomEventText(text: string): RoomEventMessage | null {
    const obj = parseAny(text);
    if (!obj) return null;
    if (obj.kind !== 'room-event') return null;
    if (!TYPES.includes(obj.type)) return null;
    if (typeof obj.roomId !== 'string' || obj.roomId.length === 0) return null;
    return obj as RoomEventMessage;
}

/** E53.2 — parse a race-event frame; null when malformed. */
export function parseRaceEventText(text: string): RaceEventMessage | null {
    const obj = parseAny(text);
    if (!obj) return null;
    if (obj.kind !== 'race-event') return null;
    if (typeof obj.roomId !== 'string' || obj.roomId.length === 0) return null;
    const r = obj.race;
    if (!r || typeof r !== 'object') return null;
    if (!['lobby', 'countdown', 'racing', 'results'].includes(r.phase)) return null;
    if (!Array.isArray(r.standings)) return null;
    return obj as RaceEventMessage;
}
