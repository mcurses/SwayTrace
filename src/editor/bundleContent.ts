import type { TrackBundle } from './EditorState';

/**
 * True when a bundle holds nothing a creator made: no road, no hand-drawn
 * bounds, no decorations, regions or terrain. Leaving the editor with such
 * a bundle that was never saved must not create a "New Track" entry.
 */
export function isEmptyTrackBundle(bundle: TrackBundle): boolean {
    return bundle.centerPath.length === 0
        && !(bundle.manualBounds?.length)
        && !(bundle.decorations?.length)
        && !(bundle.regions?.length)
        && !(bundle.terrainFeatures?.length);
}
