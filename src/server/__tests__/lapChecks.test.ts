import { describe, expect, it, jest } from '@jest/globals';
import { centerLineLength, LapBounds, LAP_SPEED_CEILING_PX_PER_S, minLapMsForCenterLine } from '../lapBounds';
import { COLLECTIBLE_MAX_ALIVE, RoomChannels } from '../roomChannels';

describe('lap lower bound (E60.5)', () => {
    const square = (side: number) => [
        { x: 0, y: 0 }, { x: side, y: 0 }, { x: side, y: side }, { x: 0, y: side },
    ];

    it('measures the open polyline through the centre-path nodes and skips broken nodes', () => {
        expect(centerLineLength(square(100))).toBe(300);
        expect(centerLineLength([{ x: 0, y: 0 }, { x: 'a' }, null, { x: 3, y: 4 }])).toBe(5);
        expect(centerLineLength(undefined)).toBe(0);
    });

    it('never goes below the floor, and grows with the track', () => {
        expect(minLapMsForCenterLine(square(100), 1000)).toBe(1000);
        const side = LAP_SPEED_CEILING_PX_PER_S * 4; // 12 x ceiling px of line, halved: 6 s
        expect(minLapMsForCenterLine(square(side), 1000)).toBe(6000);
    });

    it('uses the floor for a track the server has no file for, and reads each file once', () => {
        const read = jest.fn((id: string) => (id === 'longtrack1' ? { centerPath: square(LAP_SPEED_CEILING_PX_PER_S * 4) } : null));
        const bounds = new LapBounds(read, 1000, 3_600_000);
        expect(bounds.minLapMs('default')).toBe(1000);
        expect(bounds.minLapMs('longtrack1')).toBe(6000);
        expect(bounds.minLapMs('longtrack1')).toBe(6000);
        expect(read).toHaveBeenCalledTimes(2);
        bounds.invalidate('longtrack1');
        bounds.minLapMs('longtrack1');
        expect(read).toHaveBeenCalledTimes(3);
    });

    it('believes only laps between the track bound and the ceiling', () => {
        const bounds = new LapBounds(() => ({ centerPath: square(LAP_SPEED_CEILING_PX_PER_S * 4) }), 1000, 3_600_000);
        expect(bounds.believable('t', 5999)).toBe(false);
        expect(bounds.believable('t', 6000)).toBe(true);
        expect(bounds.believable('t', 3_600_001)).toBe(false);
        expect(bounds.believable('t', NaN)).toBe(false);
    });
});

describe('RoomChannels (E60.5)', () => {
    const burst = { x: 1, y: 2, vx: 3, vy: 4 };

    it('gives every room its own pickups', () => {
        const ch = new RoomChannels();
        const a = ch.get('roomA').collectibles.map((c) => c.id);
        const b = ch.get('roomB').collectibles.map((c) => c.id);
        expect(a).toHaveLength(COLLECTIBLE_MAX_ALIVE);
        expect(a).not.toEqual(b);
    });

    it('a pickup replaces the item in that room only and queues the burst there', () => {
        const ch = new RoomChannels();
        const target = ch.get('roomA').collectibles[0].id;
        const before = ch.get('roomB').collectibles.map((c) => c.id);
        expect(ch.pickup('roomA', target, burst)).toBe(true);
        expect(ch.pickup('roomA', target, burst)).toBe(false); // second picker loses
        expect(ch.pickup('roomB', target, burst)).toBe(false); // not that room's item
        expect(ch.get('roomA').collectibles.map((c) => c.id)).not.toContain(target);
        expect(ch.get('roomA').collectibles).toHaveLength(COLLECTIBLE_MAX_ALIVE);
        expect(ch.get('roomB').collectibles.map((c) => c.id)).toEqual(before);
        expect(ch.drain('roomB').bursts).toEqual([]);
        expect(ch.drain('roomA').bursts).toEqual([burst]);
        expect(ch.drain('roomA').bursts).toEqual([]);
    });

    it('forgets channels whose room or session is gone', () => {
        const ch = new RoomChannels();
        ch.get('a'); ch.get('b'); ch.get('c');
        ch.drop('a');
        ch.prune((k) => k === 'c');
        expect(ch.size).toBe(1);
    });
});
