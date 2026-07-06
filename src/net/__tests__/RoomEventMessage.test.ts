import { describe, expect, it } from '@jest/globals';
import { parseRoomEventText } from '../RoomEventMessage';

describe('parseRoomEventText (E52.3 — ws room-event side channel)', () => {
    it('parses a valid track-changed event', () => {
        const msg = parseRoomEventText(JSON.stringify({
            kind: 'room-event', type: 'track-changed', roomId: 'r1',
            room: { id: 'r1', name: 'Room', hostSessionId: 'h', hostName: 'H', currentTrackId: 't2', participantCount: 2, createdAt: 1 },
        }));
        expect(msg?.type).toBe('track-changed');
        expect(msg?.room?.currentTrackId).toBe('t2');
    });

    it('parses room-closed without a room summary', () => {
        const msg = parseRoomEventText(JSON.stringify({ kind: 'room-event', type: 'room-closed', roomId: 'r1' }));
        expect(msg?.type).toBe('room-closed');
        expect(msg?.room).toBeUndefined();
    });

    it('rejects garbage, wrong kind, unknown type, and missing roomId', () => {
        expect(parseRoomEventText('not json')).toBeNull();
        expect(parseRoomEventText('42')).toBeNull();
        expect(parseRoomEventText(JSON.stringify({ kind: 'other', type: 'track-changed', roomId: 'r1' }))).toBeNull();
        expect(parseRoomEventText(JSON.stringify({ kind: 'room-event', type: 'nonsense', roomId: 'r1' }))).toBeNull();
        expect(parseRoomEventText(JSON.stringify({ kind: 'room-event', type: 'member-joined' }))).toBeNull();
    });
});
