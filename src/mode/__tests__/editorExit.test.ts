/**
 * E63.6 — what leaving the editor does, decided in one pure function that
 * every way out (Exit button, menu, keys, agent) goes through.
 */
import { describe, expect, it } from '@jest/globals';
import { planExit } from '../editorExit';

const situation = (over: Partial<Parameters<typeof planExit>[0]> = {}) => ({
    dirty: false, empty: false, stored: true, ...over,
});

describe('planExit without a choice (Exit button, menu toggle)', () => {
    it('leaves at once when nothing is unsaved, back to the stored track', () => {
        expect(planExit(situation())).toEqual({ kind: 'leave', save: false, destination: 'working' });
    });

    it('asks when there are unsaved changes', () => {
        expect(planExit(situation({ dirty: true }))).toEqual({ kind: 'ask' });
    });

    it('does not ask about an empty track that was never stored: there is nothing to keep', () => {
        expect(planExit(situation({ dirty: true, empty: true, stored: false })))
            .toEqual({ kind: 'leave', save: false, destination: 'before' });
    });

    it('asks about an emptied track that is stored: saving it would empty the stored one', () => {
        expect(planExit(situation({ dirty: true, empty: true, stored: true }))).toEqual({ kind: 'ask' });
    });

    it('goes back to the track driven before when the editor track was never stored', () => {
        expect(planExit(situation({ stored: false }))).toEqual({ kind: 'leave', save: false, destination: 'before' });
    });
});

describe('planExit with a choice from the dialog', () => {
    it('save: writes the track and drives it', () => {
        expect(planExit(situation({ dirty: true }), 'save')).toEqual({ kind: 'leave', save: true, destination: 'working' });
        expect(planExit(situation({ dirty: true, stored: false }), 'save'))
            .toEqual({ kind: 'leave', save: true, destination: 'working' });
    });

    it('save with nothing unsaved writes nothing', () => {
        expect(planExit(situation(), 'save')).toEqual({ kind: 'leave', save: false, destination: 'working' });
        expect(planExit(situation({ dirty: true, empty: true, stored: false }), 'save'))
            .toEqual({ kind: 'leave', save: false, destination: 'before' });
    });

    it('discard: writes nothing, drives the stored version or the track before', () => {
        expect(planExit(situation({ dirty: true }), 'discard')).toEqual({ kind: 'leave', save: false, destination: 'working' });
        expect(planExit(situation({ dirty: true, stored: false }), 'discard'))
            .toEqual({ kind: 'leave', save: false, destination: 'before' });
    });
});
