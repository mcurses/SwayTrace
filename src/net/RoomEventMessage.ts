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

/** Parse a ws text frame; null when it isn't a well-formed room event. */
export function parseRoomEventText(text: string): RoomEventMessage | null {
    let obj: any;
    try {
        obj = JSON.parse(text);
    } catch {
        return null;
    }
    if (!obj || typeof obj !== 'object') return null;
    if (obj.kind !== 'room-event') return null;
    if (!TYPES.includes(obj.type)) return null;
    if (typeof obj.roomId !== 'string' || obj.roomId.length === 0) return null;
    return obj as RoomEventMessage;
}
