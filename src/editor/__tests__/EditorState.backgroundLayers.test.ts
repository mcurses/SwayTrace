import { describe, expect, it } from '@jest/globals';
import { EditorState, BackgroundLayer } from '../EditorState';
import { presetToLayers } from '../backgroundPresets';

function fresh(): EditorState {
    const s = new EditorState();
    return s;
}

describe('EditorState backgroundLayers — E20.1', () => {
    it('starts empty', () => {
        expect(fresh().backgroundLayers).toEqual([]);
    });

    it('addBackgroundLayer + removeBackgroundLayer round-trips', () => {
        const s = fresh();
        const layer: BackgroundLayer = {
            id: 'bg1', layer: -5, kind: 'solid', color: '#112233', alpha: 0.8, visible: true,
        };
        s.addBackgroundLayer(layer);
        expect(s.backgroundLayers).toHaveLength(1);
        expect(s.backgroundLayers[0].color).toBe('#112233');
        s.removeBackgroundLayer('bg1');
        expect(s.backgroundLayers).toEqual([]);
    });

    it('updateBackgroundLayer mutates the matching entry', () => {
        const s = fresh();
        s.addBackgroundLayer({ id: 'b', layer: -2, kind: 'solid', color: '#000', visible: true });
        s.updateBackgroundLayer('b', { color: '#ff0000', alpha: 0.5 });
        expect(s.backgroundLayers[0].color).toBe('#ff0000');
        expect(s.backgroundLayers[0].alpha).toBe(0.5);
    });

    it('reorderBackgroundLayer moves entry to the requested index (clamped)', () => {
        const s = fresh();
        s.addBackgroundLayer({ id: 'a', layer: -1, kind: 'solid', visible: true });
        s.addBackgroundLayer({ id: 'b', layer: -2, kind: 'solid', visible: true });
        s.addBackgroundLayer({ id: 'c', layer: -3, kind: 'solid', visible: true });
        s.reorderBackgroundLayer('a', 2);
        expect(s.backgroundLayers.map(l => l.id)).toEqual(['b', 'c', 'a']);
        // Clamp to range
        s.reorderBackgroundLayer('a', 99);
        expect(s.backgroundLayers.map(l => l.id)).toEqual(['b', 'c', 'a']);
        s.reorderBackgroundLayer('a', -5);
        expect(s.backgroundLayers.map(l => l.id)).toEqual(['a', 'b', 'c']);
    });

    it('toBundle / fromBundle preserves layers', () => {
        const s = fresh();
        s.addBackgroundLayer({ id: 'pat', layer: -7, kind: 'pattern', sprite: 'a.png', tileScale: 1.5, alpha: 0.9, visible: true });
        s.addBackgroundLayer({ id: 'sol', layer: -1, kind: 'solid', color: '#abc', visible: false });
        const bundle = s.toBundle();
        const s2 = new EditorState();
        s2.fromBundle(bundle);
        expect(s2.backgroundLayers).toHaveLength(2);
        expect(s2.backgroundLayers[0].sprite).toBe('a.png');
        expect(s2.backgroundLayers[1].visible).toBe(false);
    });

    it('omits backgroundLayers from bundle when empty', () => {
        expect(fresh().toBundle().backgroundLayers).toBeUndefined();
    });

    // E20.5 — legacy bundle migration.
    it('migrates a legacy bundle (background preset + no layers) on load', () => {
        const s = fresh();
        const bundle = s.toBundle();
        bundle.background = 'starField';
        bundle.backgroundLayers = undefined;
        const s2 = new EditorState();
        s2.fromBundle(bundle);
        // Should be populated from the starField preset (3 layers).
        expect(s2.backgroundLayers.length).toBeGreaterThanOrEqual(3);
        expect(s2.backgroundLayers.every(l => l.kind === 'pattern' || l.kind === 'solid')).toBe(true);
    });

    it('absorbs legacy deepBackground into backgroundLayers when no explicit layers exist', () => {
        const s = fresh();
        const bundle = s.toBundle();
        bundle.background = 'jungle';
        bundle.backgroundLayers = undefined;
        bundle.deepBackground = { layer: -2, sprite: 'assets/chasm.png', depth: 0.3 };
        const s2 = new EditorState();
        s2.fromBundle(bundle);
        // Preset (3) + the deepBackground entry (1) = 4.
        expect(s2.backgroundLayers.length).toBe(4);
        const deepEntry = s2.backgroundLayers.find(l => l.sprite === 'assets/chasm.png');
        expect(deepEntry).toBeDefined();
        expect(deepEntry?.kind).toBe('pattern');
        expect(deepEntry?.layer).toBe(-2);
    });

    it('explicit backgroundLayers take precedence over deepBackground absorption', () => {
        const s = fresh();
        s.addBackgroundLayer({ id: 'x', layer: -3, kind: 'solid', color: '#fff', visible: true });
        const bundle = s.toBundle();
        bundle.deepBackground = { layer: -2, sprite: 'assets/chasm.png', depth: 0.3 };
        const s2 = new EditorState();
        s2.fromBundle(bundle);
        // Should keep the explicit layer; deepBackground is NOT absorbed
        // when backgroundLayers is already populated.
        expect(s2.backgroundLayers).toHaveLength(1);
        expect(s2.backgroundLayers[0].id).toBe('x');
    });
});

describe('backgroundPresets — E20.4 migration helpers', () => {
    it('starField preset returns 3 pattern layers at negative perspective layers', () => {
        const layers = presetToLayers('starField');
        expect(layers).toHaveLength(3);
        expect(layers.every(l => l.kind === 'pattern')).toBe(true);
        expect(layers.every(l => l.layer < 0)).toBe(true);
        expect(layers.every(l => typeof l.sprite === 'string')).toBe(true);
    });

    it('jungle preset returns 3 layers with distinct sprites', () => {
        const layers = presetToLayers('jungle');
        expect(layers).toHaveLength(3);
        const sprites = new Set(layers.map(l => l.sprite));
        expect(sprites.size).toBe(3);
    });

    it('unknown preset name returns empty list', () => {
        expect(presetToLayers('nonexistent')).toEqual([]);
    });

    it('preset entries have stable shape (id, visible, alpha defaulted)', () => {
        for (const l of presetToLayers('starField')) {
            expect(typeof l.id).toBe('string');
            expect(l.visible).toBe(true);
            expect(l.alpha).toBe(1);
        }
    });
});
