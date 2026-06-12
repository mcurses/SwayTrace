/**
 * E46 — partition an ascending layer list at the local car's layer for
 * the 2.5D occlusion split. Layers ≤ split paint BELOW the car; layers
 * > split paint OVER it (mirrors DecorationRenderer's `aboveLayer >
 * playerLayer` rule). Pure; the composite loop consumes the boundary.
 */
export interface LayerSplit {
    below: number[];
    above: number[];
}

export function splitLayers(layers: readonly number[], splitLayer: number): LayerSplit {
    const below: number[] = [];
    const above: number[] = [];
    for (const L of layers) {
        if (L > splitLayer) above.push(L);
        else below.push(L);
    }
    return { below, above };
}

/**
 * Index of the first layer strictly above `splitLayer` in an ascending
 * list, or `layers.length` if none (car is on/above the top layer). The
 * composite loop fires the car overlay just before this index.
 */
export function firstAboveIndex(layers: readonly number[], splitLayer: number): number {
    for (let i = 0; i < layers.length; i++) {
        if (layers[i] > splitLayer) return i;
    }
    return layers.length;
}
