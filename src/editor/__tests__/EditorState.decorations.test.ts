import { describe, expect, it } from '@jest/globals';
import { EditorState, TrackBundle, TrackDecoration } from '../EditorState';
import { Serializer } from '../Serializer';

describe('TrackDecoration in bundle', () => {
    it('TrackBundle.decorations is optional — old bundles without it still validate', () => {
        const bundle: TrackBundle = {
            version: 1,
            id: 'custom_abc',
            name: 'Old Bundle',
            mapSize: { width: 1000, height: 1000 },
            background: 'starField',
            centerPath: [],
            defaultWidth: 120,
            widthProfile: [],
            resampleN: 256,
            applyAutoShrink: true,
            derived: {},
            createdAt: 0,
            updatedAt: 0,
        };
        expect((Serializer as any).validateBundle(bundle)).toBe(true);
    });

    it('TrackBundle.decorations round-trips through EditorState.toBundle/fromBundle', () => {
        const decor: TrackDecoration = {
            id: 'd1',
            sprite: 'decor/palm.png',
            x: 100,
            y: 200,
            scale: 1.5,
            rotation: 0.3,
            aboveLayer: 1,
        };
        const state = new EditorState();
        state.addDecoration(decor);
        const bundle = state.toBundle();
        expect(bundle.decorations).toEqual([decor]);

        const restored = new EditorState();
        restored.fromBundle(bundle);
        expect(restored.decorations).toEqual([decor]);
    });

    it('EditorState.removeDecoration drops the entry', () => {
        const state = new EditorState();
        state.addDecoration({ id: 'a', sprite: 's', x: 0, y: 0, aboveLayer: 1 });
        state.addDecoration({ id: 'b', sprite: 's', x: 0, y: 0, aboveLayer: 1 });
        state.removeDecoration('a');
        expect(state.decorations.map(d => d.id)).toEqual(['b']);
    });
});
