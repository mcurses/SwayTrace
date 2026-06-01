import { describe, expect, it } from '@jest/globals';
import { effectiveLayerState, DEFAULT_LAYER_STATE, LayerVisualState } from '../react/LayerPanelReact';

function make(overrides: Partial<LayerVisualState>): LayerVisualState {
    return { ...DEFAULT_LAYER_STATE, ...overrides };
}

describe('effectiveLayerState', () => {
    it('returns the raw state when no layer is soloed', () => {
        const states = new Map<number, LayerVisualState>([
            [0, make({ visible: true })],
            [1, make({ visible: false })],
        ]);
        expect(effectiveLayerState(0, states).visible).toBe(true);
        expect(effectiveLayerState(1, states).visible).toBe(false);
    });

    it('isolates soloed layers — others become invisible', () => {
        const states = new Map<number, LayerVisualState>([
            [0, make({ visible: true })],
            [1, make({ visible: true, soloed: true })],
            [2, make({ visible: true })],
        ]);
        expect(effectiveLayerState(0, states).visible).toBe(false);
        expect(effectiveLayerState(1, states).visible).toBe(true);
        expect(effectiveLayerState(2, states).visible).toBe(false);
    });

    it('returns DEFAULT for a layer without an entry', () => {
        const states = new Map<number, LayerVisualState>();
        expect(effectiveLayerState(7, states)).toEqual(DEFAULT_LAYER_STATE);
    });

    it('returns DEFAULT (with solo=false) for an unconfigured layer even when others are soloed', () => {
        const states = new Map<number, LayerVisualState>([
            [1, make({ visible: true, soloed: true })],
        ]);
        // Layer 0 is unconfigured. With another layer soloed, layer 0 must be invisible.
        expect(effectiveLayerState(0, states).visible).toBe(false);
    });

    it('preserves lock and opacity when isolating soloed layers', () => {
        const states = new Map<number, LayerVisualState>([
            [0, make({ visible: true, locked: true, opacity: 0.5 })],
            [1, make({ visible: true, soloed: true })],
        ]);
        const eff = effectiveLayerState(0, states);
        expect(eff.locked).toBe(true);
        expect(eff.opacity).toBe(0.5);
        expect(eff.visible).toBe(false);
    });
});
