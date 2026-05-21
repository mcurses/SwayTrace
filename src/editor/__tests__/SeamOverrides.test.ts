import { describe, expect, it } from '@jest/globals';
import { EditorState, TrackBundle } from '../EditorState';
import { chunkByLayer } from '../LayerChunker';

describe('Seam overrides (E07.6)', () => {
    it('round-trips through EditorState.toBundle / fromBundle', () => {
        const state = new EditorState();
        state.setSeamOverride('n3', { kind: 'ramp', launchZVelocity: 800 });
        const bundle = state.toBundle();
        expect(bundle.seamOverrides).toEqual([{ nodeId: 'n3', kind: 'ramp', launchZVelocity: 800 }]);

        const restored = new EditorState();
        restored.fromBundle(bundle);
        expect(restored.getSeamOverride('n3')).toEqual({ nodeId: 'n3', kind: 'ramp', launchZVelocity: 800 });
    });

    it('isSeamNode true when current node layer differs from previous', () => {
        const state = new EditorState();
        state.addNode({ id: 'a', x: 0, y: 0, type: 'corner', layer: 0 });
        state.addNode({ id: 'b', x: 100, y: 0, type: 'corner', layer: 1 });
        state.addNode({ id: 'c', x: 200, y: 0, type: 'corner', layer: 1 });
        expect(state.isSeamNode('a')).toBe(true);  // wraps; prev is 'c' at layer 1, cur 'a' at layer 0
        expect(state.isSeamNode('b')).toBe(true);
        expect(state.isSeamNode('c')).toBe(false);
    });

    it('chunkByLayer auto-transition uses override kind and launchZVelocity', () => {
        const centerPath = [
            { id: 'a', x: 0, y: 0, type: 'corner' as const, layer: 0 },
            { id: 'b', x: 100, y: 0, type: 'corner' as const, layer: 1 },
            { id: 'c', x: 200, y: 0, type: 'corner' as const, layer: 0 },
        ];
        const samples = centerPath.map((n, i) => ({
            x: n.x, y: n.y, t: 0, sFrac: i / centerPath.length,
        }));
        const widthProfile = samples.map(() => 1);
        const { autoTransitions } = chunkByLayer({
            centerPath, samples, defaultWidth: 100, widthProfile,
            seamOverrides: [{ nodeId: 'b', kind: 'ramp', launchZVelocity: 800 }],
        });
        const seamAtB = autoTransitions.find(t => t.fromLayer === 0 && t.toLayer === 1);
        expect(seamAtB).toBeDefined();
        expect(seamAtB!.kind).toBe('ramp');
        expect(seamAtB!.launchZVelocity).toBe(800);
    });
});
