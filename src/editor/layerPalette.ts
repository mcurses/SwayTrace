/**
 * Single source-of-truth for layer→colour mapping in the editor.
 *
 * Used by:
 *   - node tint in `EditorManager.drawCenterlineNodes`
 *   - per-chunk fill + stroke in `EditorManager.drawChunkedRibbonPreview`
 *   - centerline segment tint in `EditorManager.drawSegmentedCenterline` (9.2)
 *   - layer-panel swatches in `LayerPanel` (9.1)
 *   - cursor-depth HUD (9.3)
 *   - cross-section diagram bands (9.4)
 *
 * Keep the formula stable — bumping the palette mid-project would shift
 * the visual identity of every existing track.
 */

const LAYER0_HUE = 50; // amber (matches the old default node tint)

export function layerHue(layer: number): number {
    if (layer === 0) return LAYER0_HUE;
    return (180 + layer * 60) % 360;
}

export function layerStroke(layer: number, alpha = 0.85): string {
    return `hsla(${layerHue(layer)}, 80%, 60%, ${alpha})`;
}

export function layerFill(layer: number, alpha = 0.18): string {
    return `hsla(${layerHue(layer)}, 80%, 50%, ${alpha})`;
}

export function layerSwatch(layer: number): string {
    return `hsl(${layerHue(layer)}, 80%, 55%)`;
}
