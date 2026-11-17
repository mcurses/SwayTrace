import { describe, expect, it } from '@jest/globals';
import { PresenceTracker } from '../presence';

describe('PresenceTracker (E60.4)', () => {
    const online = (...ids: string[]) => (s: string) => ids.includes(s);

    it('reports a member only after a full grace period without a socket', () => {
        const t = new PresenceTracker(1000);
        expect(t.sweep(0, ['a', 'b'], online('a'))).toEqual([]);
        expect(t.sweep(999, ['a', 'b'], online('a'))).toEqual([]);
        expect(t.sweep(1000, ['a', 'b'], online('a'))).toEqual(['b']);
    });

    it('a member who reconnects within the grace period keeps the seat, and the clock restarts', () => {
        const t = new PresenceTracker(1000);
        t.sweep(0, ['a'], online());
        expect(t.sweep(800, ['a'], online('a'))).toEqual([]);
        expect(t.sweep(1500, ['a'], online())).toEqual([]);
        expect(t.sweep(2400, ['a'], online())).toEqual([]);
        expect(t.sweep(2500, ['a'], online())).toEqual(['a']);
    });

    it('a member who never had a socket is measured from the first sweep that saw them', () => {
        const t = new PresenceTracker(1000);
        expect(t.sweep(5000, ['restored'], online())).toEqual([]);
        expect(t.sweep(6000, ['restored'], online())).toEqual(['restored']);
    });

    it('reports a session once even when it sits in several rooms, and once per absence', () => {
        const t = new PresenceTracker(1000);
        t.sweep(0, ['a', 'a'], online());
        expect(t.sweep(1000, ['a', 'a'], online())).toEqual(['a']);
        // Still listed (the caller has not removed them yet): a new period starts.
        expect(t.sweep(1100, ['a'], online())).toEqual([]);
    });

    it('forgets sessions that left on their own', () => {
        const t = new PresenceTracker(1000);
        t.sweep(0, ['a'], online());
        t.sweep(500, [], online());
        expect(t.sweep(1200, ['a'], online())).toEqual([]);
    });
});
