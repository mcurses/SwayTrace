import { describe, expect, it, jest } from '@jest/globals';
import { RaceController } from '../RaceController';
import type { RaceEventMessage } from '../../net/RoomEventMessage';

function evt(overrides: any = {}): RaceEventMessage {
    return {
        kind: 'race-event',
        roomId: 'r1',
        race: {
            phase: 'countdown',
            phaseEndsAtMs: 6000,
            durationMs: 60_000,
            standings: [],
            ...overrides,
        },
    };
}

describe('RaceController (E53.2 — client race state)', () => {
    it('applies snapshots for the current room and fires callbacks', () => {
        const onSnapshot = jest.fn();
        const onPhaseChange = jest.fn();
        const rc = new RaceController({ onSnapshot, onPhaseChange });
        rc.applyPushedRace(evt(), 'r1');
        expect(rc.race?.phase).toBe('countdown');
        expect(onSnapshot).toHaveBeenCalledTimes(1);
        expect(onPhaseChange).toHaveBeenCalledWith('countdown', expect.anything());
    });

    it('ignores events for other rooms', () => {
        const onSnapshot = jest.fn();
        const rc = new RaceController({ onSnapshot });
        rc.applyPushedRace(evt(), 'OTHER-room');
        expect(rc.race).toBeNull();
        expect(onSnapshot).not.toHaveBeenCalled();
    });

    it('fires onPhaseChange only when the server phase actually changes', () => {
        const onPhaseChange = jest.fn();
        const rc = new RaceController({ onPhaseChange });
        rc.applyPushedRace(evt(), 'r1');
        rc.applyPushedRace(evt(), 'r1'); // same phase (standings refresh)
        expect(onPhaseChange).toHaveBeenCalledTimes(1);
        rc.applyPushedRace(evt({ phase: 'racing', phaseEndsAtMs: 66_000 }), 'r1');
        expect(onPhaseChange).toHaveBeenCalledTimes(2);
    });

    it('effectivePhase flips at the deadline without a new push', () => {
        const rc = new RaceController();
        rc.applyPushedRace(evt(), 'r1'); // countdown ends at 6000
        expect(rc.effectivePhase(5999)).toBe('countdown');
        expect(rc.effectivePhase(6000)).toBe('racing');

        rc.applyPushedRace(evt({ phase: 'racing', phaseEndsAtMs: 66_000 }), 'r1');
        expect(rc.effectivePhase(65_999)).toBe('racing');
        expect(rc.effectivePhase(66_000)).toBe('results');
    });

    it('msUntilPhaseEnd counts down and floors at 0', () => {
        const rc = new RaceController();
        rc.applyPushedRace(evt(), 'r1');
        expect(rc.msUntilPhaseEnd(4000)).toBe(2000);
        expect(rc.msUntilPhaseEnd(9999)).toBe(0);
    });

    it('clear() resets to inert lobby', () => {
        const rc = new RaceController();
        rc.applyPushedRace(evt(), 'r1');
        rc.clear();
        expect(rc.race).toBeNull();
        expect(rc.effectivePhase(0)).toBe('lobby');
    });
});
