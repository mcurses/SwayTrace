/**
 * E63.2 — the starts a new track can have: empty, a ready-made loop, or a
 * copy of a built-in track. All are built in memory; none touches storage.
 */
import { describe, expect, it } from '@jest/globals';
import { bundleFromBuiltinTrack, loopTemplateBundle, newTrackDraft, BuiltinTrackSource } from '../trackTemplates';
import { validateTrack } from '../trackValidation';
import { EditorState } from '../EditorState';
import { BoundsGenerator } from '../BoundsGenerator';
import { isEmptyTrackBundle } from '../bundleContent';
import { EDITOR_TO_WORLD_SCALE } from '../../config/Scale';

function deepFreeze<T>(o: T): T {
    if (o && typeof o === 'object') {
        Object.freeze(o);
        for (const v of Object.values(o as Record<string, unknown>)) deepFreeze(v);
    }
    return o;
}

const builtin = (): BuiltinTrackSource => ({
    background: 'desert',
    mapSize: { width: 6000, height: 4800 },
    bounds: [
        [[600, 600], [1200, 600], [1200, 1200], [600, 1200]],
        [[0, 0], [3000, 0], [3000, 3000], [0, 3000]],
    ],
});

describe('loopTemplateBundle', () => {
    it('is a closed loop with a start line and no issues at all', () => {
        const b = loopTemplateBundle();
        expect(b.centerPath.length).toBeGreaterThanOrEqual(3);
        expect(b.finishLine).toBeDefined();
        expect(validateTrack(b)).toEqual([]);
    });

    it('gets its walls from the normal generator', () => {
        const state = new EditorState();
        state.fromBundle(loopTemplateBundle());
        expect(state.manualBounds).toBeFalsy();
        const result = new BoundsGenerator().generateBoundsAndCheckpoints(state);
        expect(result.bounds).toHaveLength(2);
        expect(result.bounds[0].length).toBeGreaterThan(10);
        expect((result.checkpoints ?? []).length).toBeGreaterThan(0);
    });

    it('is a new track every time', () => {
        expect(loopTemplateBundle().id).not.toBe(loopTemplateBundle().id);
    });
});

describe('bundleFromBuiltinTrack', () => {
    it('turns the walls into hand-drawn bounds in editor units', () => {
        const b = bundleFromBuiltinTrack(builtin(), 'Desert (copy)');
        expect(b.name).toBe('Desert (copy)');
        expect(b.background).toBe('desert');
        expect(b.manualBounds?.[0][1]).toEqual([1200 / EDITOR_TO_WORLD_SCALE, 600 / EDITOR_TO_WORLD_SCALE]);
    });

    it('never changes the built-in track, now or when the copy is edited', () => {
        const source = deepFreeze(builtin());
        const before = JSON.stringify(source);
        const b = bundleFromBuiltinTrack(source, 'X');
        b.manualBounds![0][0][0] = 99;
        b.mapSize.width = 1;
        expect(JSON.stringify(source)).toBe(before);
    });
});

describe('newTrackDraft', () => {
    it('makes an empty track', () => {
        expect(isEmptyTrackBundle(newTrackDraft({ kind: 'empty' }))).toBe(true);
    });

    it('makes the loop', () => {
        expect(validateTrack(newTrackDraft({ kind: 'loop' }))).toEqual([]);
    });

    it('makes a copy of a built-in track named after it', () => {
        const b = newTrackDraft({ kind: 'builtin', track: builtin(), displayName: 'Desert' });
        expect(b.name).toBe('Desert (copy)');
        expect(b.manualBounds).toHaveLength(2);
    });
});
