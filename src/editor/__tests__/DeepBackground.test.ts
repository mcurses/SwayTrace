import { describe, expect, it } from '@jest/globals';
import { EditorState } from '../EditorState';

describe('Deep background config (E07.7)', () => {
    it('round-trips through EditorState.toBundle / fromBundle', () => {
        const state = new EditorState();
        state.deepBackground = { layer: 1, sprite: 'assets/decor/parallax/chasm.svg', depth: 0.3 };
        const bundle = state.toBundle();
        expect(bundle.deepBackground).toEqual({
            layer: 1,
            sprite: 'assets/decor/parallax/chasm.svg',
            depth: 0.3,
        });

        const restored = new EditorState();
        restored.fromBundle(bundle);
        expect(restored.deepBackground).toEqual({
            layer: 1,
            sprite: 'assets/decor/parallax/chasm.svg',
            depth: 0.3,
        });
    });

    it('legacy bundle without deepBackground loads with undefined', () => {
        const state = new EditorState();
        const bundle = state.toBundle();
        expect(bundle.deepBackground).toBeUndefined();
        const restored = new EditorState();
        restored.fromBundle(bundle);
        expect(restored.deepBackground).toBeUndefined();
    });
});
