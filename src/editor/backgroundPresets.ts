/**
 * E20.4 — bridge the legacy `BackgroundData` named presets
 * (`'starField'`, `'jungle'`) to the new editable `BackgroundLayer[]`
 * format. Each preset's hard-coded `ParallaxLayer` stack maps 1:1 to
 * `BackgroundLayer` entries with `kind: 'pattern'`.
 *
 * Used in two places:
 * - Bundle load migration (20.1): when a track has
 *   `bundle.background = 'starField'` but no `backgroundLayers`, fill
 *   `backgroundLayers` from this preset so old tracks still render.
 * - Editor "Load preset" dropdown (20.3): writes the preset entries
 *   into the track so the user can edit from a known good baseline.
 */
import { BackgroundLayer } from './EditorState';

/**
 * Map the legacy parallax `z` (0..1 — 0 = locked, 1 = full motion)
 * onto the perspective-layer system (negative integer; factor < 1).
 * The legacy `z = 0.95` value works out to roughly layer −13 under
 * the perspective formula `factor = H / (H − L)` with H = 20:
 *   factor = 0.95 ⇒ 20 / (20 − L) = 0.95 ⇒ L ≈ −1.05
 * So `z` is mapped linearly: `layer = -round((1 - z) * 20)` gives a
 * close approximation that puts deep-bg sprites firmly in the
 * negative-layer range without re-deriving the formula.
 */
function zToLayer(z: number): number {
    // Floor at -1: backgrounds always live behind the road plane.
    return Math.min(-1, -Math.round((1 - z) * 20));
}

function rid(prefix: string): string {
    return `${prefix}_${Math.random().toString(36).slice(2, 9)}`;
}

export function presetToLayers(name: string): BackgroundLayer[] {
    switch (name) {
        case 'starField':
            // P123 — sprites use the `proc:` scheme so the renderer
            // generates them with proceduralStarfield.ts instead of
            // fetching the (now-deleted) PNGs.
            // NOTE: layer order matches the legacy BackgroundData.starField()
            // — the rich/galaxy tile is the FOREGROUND layer (closest to
            // camera), the two lo-dens tiles sit deeper.
            return [
                {
                    id: rid('bg'), kind: 'pattern', layer: zToLayer(0.95),
                    sprite: 'proc:starfield-lo', tileScale: 1.9, alpha: 1, visible: true,
                },
                {
                    id: rid('bg'), kind: 'pattern', layer: zToLayer(0.987),
                    sprite: 'proc:starfield-lo', tileScale: 1.5, alpha: 1, visible: true,
                },
                {
                    id: rid('bg'), kind: 'pattern', layer: zToLayer(0.998),
                    sprite: 'proc:starfield-rich', tileScale: 3.0, alpha: 1, visible: true,
                },
            ];
        case 'jungle':
            return [
                {
                    id: rid('bg'), kind: 'pattern', layer: zToLayer(0.95),
                    sprite: 'assets/jungle_bottom2.png', tileScale: 1.0, alpha: 1, visible: true,
                },
                {
                    id: rid('bg'), kind: 'pattern', layer: zToLayer(0.867),
                    sprite: 'assets/jungle_med.png', tileScale: 1.1, alpha: 1, visible: true,
                },
                {
                    id: rid('bg'), kind: 'pattern', layer: zToLayer(0.785),
                    sprite: 'assets/jungle_top_a.png', tileScale: 1.2, alpha: 1, visible: true,
                },
            ];
        default:
            return [];
    }
}

export const PRESET_NAMES = ['starField', 'jungle'] as const;
