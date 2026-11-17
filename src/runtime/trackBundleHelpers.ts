/**
 * Pure helpers for reading per-track bundle data — pulled out of
 * Game.ts in E36 so the lookups can be tested in isolation and the
 * Game orchestrator doesn't have to host them.
 */
import { Integrations } from '../editor/Integrations';
import type { TrackDecoration, BackgroundLayer } from '../editor/EditorState';
import { presetToLayers } from '../editor/backgroundPresets';
import { EDITOR_TO_WORLD_SCALE } from '../config/Scale';

/**
 * Custom-track decorations are stored in editor units; we scale to
 * world units once here so the runtime can treat them like any other
 * world-space draw target.
 */
export function loadDecorationsForTrack(name: string): TrackDecoration[] {
    if (!Integrations.isCustomTrack(name)) return [];
    const bundle = Integrations.getPlayableTrackBundle(name);
    if (!bundle?.decorations) return [];
    const s = EDITOR_TO_WORLD_SCALE;
    return bundle.decorations.map((d) => ({
        ...d,
        x: d.x * s,
        y: d.y * s,
        scale: (d.scale ?? 1) * s,
    }));
}

export function loadDeepBackgroundForTrack(
    name: string,
): { layer: number; sprite: string; depth: number } | undefined {
    if (!Integrations.isCustomTrack(name)) return undefined;
    const bundle = Integrations.getPlayableTrackBundle(name);
    return bundle?.deepBackground ? { ...bundle.deepBackground } : undefined;
}

/**
 * Falls back to preset → layers migration when a bundle hasn't been
 * upgraded to the layer-based format yet (matches the migration in
 * EditorState.fromBundle).
 */
export function loadBackgroundLayersForTrack(name: string): BackgroundLayer[] {
    if (!Integrations.isCustomTrack(name)) return [];
    const bundle = Integrations.getPlayableTrackBundle(name);
    if (!bundle) return [];
    if (bundle.backgroundLayers && bundle.backgroundLayers.length > 0) {
        return bundle.backgroundLayers.map((b) => ({ ...b }));
    }
    return presetToLayers(bundle.background);
}
