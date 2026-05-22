import { TrackRegion, TrackDecoration } from './EditorState';
import { pointInPolygon } from '../race/LayerTransitionController';

export interface DepthReadout {
    /** Layers whose ribbon polygon contains the cursor, ascending. */
    layersAtCursor: number[];
    /** `aboveLayer` value of any decoration whose centre is near the cursor. */
    decorationLayers: number[];
}

/**
 * Compute which layers' chunked ribbon polygons the cursor sits inside,
 * plus any decoration footprints overlapping it. Pure — easy to test.
 *
 * Note: ribbons can be self-intersecting (one chunk's ribbon ring is a
 * single closed polygon — see LayerChunker). For point-in-polygon the
 * even-odd rule via the shared pointInPolygon implementation is fine.
 */
export function readDepthAt(
    cursor: { x: number; y: number },
    chunkedRegions: TrackRegion[],
    decorations: TrackDecoration[],
    decorationRadius: number = 24,
): DepthReadout {
    const layers = new Set<number>();
    for (const region of chunkedRegions) {
        for (const ring of region.boundaries) {
            if (pointInPolygon(cursor.x, cursor.y, ring)) {
                layers.add(region.layer);
                break;
            }
        }
    }
    const decorationLayers: number[] = [];
    for (const d of decorations) {
        const dx = d.x - cursor.x;
        const dy = d.y - cursor.y;
        if (dx * dx + dy * dy <= decorationRadius * decorationRadius) {
            decorationLayers.push(d.aboveLayer);
        }
    }
    return {
        layersAtCursor: [...layers].sort((a, b) => a - b),
        decorationLayers,
    };
}

/**
 * For each layer present in `chunkedRegions`, return whether any of its
 * chunks' bounding box contains the given X. Used by the cross-section
 * diagram (9.4) to show which layers stack at this column.
 */
export function layersPresentAtX(
    x: number,
    chunkedRegions: TrackRegion[],
): number[] {
    const set = new Set<number>();
    for (const region of chunkedRegions) {
        for (const ring of region.boundaries) {
            let minX = Infinity, maxX = -Infinity;
            for (const [px] of ring) {
                if (px < minX) minX = px;
                if (px > maxX) maxX = px;
            }
            if (x >= minX && x <= maxX) {
                set.add(region.layer);
                break;
            }
        }
    }
    return [...set].sort((a, b) => a - b);
}

export function formatDepthReadout(r: DepthReadout): string {
    if (r.layersAtCursor.length === 0 && r.decorationLayers.length === 0) {
        return 'off-track';
    }
    let text: string;
    if (r.layersAtCursor.length === 0) {
        text = 'off-track';
    } else if (r.layersAtCursor.length === 1) {
        text = `L${r.layersAtCursor[0]}`;
    } else {
        // Top of stack first, lowers labelled "under".
        const top = r.layersAtCursor[r.layersAtCursor.length - 1];
        const lower = r.layersAtCursor.slice(0, -1).map(L => `L${L}`).join(', ');
        text = `L${top} ↑ over ${lower}`;
    }
    if (r.decorationLayers.length > 0) {
        const unique = [...new Set(r.decorationLayers)].sort((a, b) => a - b);
        text += ` · decor ${unique.map(L => `L${L}`).join(',')}`;
    }
    return text;
}
