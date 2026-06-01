import { describe, expect, it } from '@jest/globals';
import { EditorState } from '../EditorState';

/**
 * P096 — when the user loads a `shared_*` track from another author
 * and modifies it, calling `forkAsCustom` should mint a new
 * `custom_<uuid>` id and tag the name. The original `shared_*` bundle
 * is untouched.
 */
describe('EditorState.forkAsCustom (P096)', () => {
    it('replaces shared_* id with a fresh custom_<uuid>', () => {
        const state = new EditorState();
        state.trackId = 'shared_abc123';
        state.trackName = 'Some Loop';
        state.forkAsCustom();
        expect(state.trackId.startsWith('custom_')).toBe(true);
        expect(state.trackId).not.toBe('shared_abc123');
    });

    it('appends "(edited)" to the name on first fork', () => {
        const state = new EditorState();
        state.trackId = 'shared_abc123';
        state.trackName = 'Some Loop';
        state.forkAsCustom();
        expect(state.trackName).toBe('Some Loop (edited)');
    });

    it('does not double-append "(edited)" if already present', () => {
        const state = new EditorState();
        state.trackId = 'shared_xyz';
        state.trackName = 'Some Loop (edited)';
        state.forkAsCustom();
        expect(state.trackName).toBe('Some Loop (edited)');
    });

    it('bumps updatedAt', async () => {
        const state = new EditorState();
        state.trackId = 'shared_t';
        state.updatedAt = 1000;
        state.forkAsCustom();
        expect(state.updatedAt).toBeGreaterThan(1000);
    });

    it('forking a fork mints a new id but keeps the (edited) tag', () => {
        const state = new EditorState();
        state.trackId = 'shared_one';
        state.trackName = 'Foo';
        state.forkAsCustom();
        const firstId = state.trackId;
        // Simulate the runtime re-publishing this fork as shared, then
        // re-editing it.
        state.trackId = 'shared_two';
        state.forkAsCustom();
        expect(state.trackId).not.toBe(firstId);
        expect(state.trackId.startsWith('custom_')).toBe(true);
        expect(state.trackName).toBe('Foo (edited)');
    });
});
