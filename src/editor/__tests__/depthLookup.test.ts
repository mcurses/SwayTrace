import { describe, expect, it } from '@jest/globals';
import { readDepthAt, formatDepthReadout, layersPresentAtX } from '../depthLookup';
import { TrackRegion } from '../EditorState';

function square(layer: number, cx: number, cy: number, size = 10): TrackRegion {
    const h = size / 2;
    return {
        id: `r${layer}_${cx}_${cy}`,
        layer,
        boundaries: [[[cx - h, cy - h], [cx + h, cy - h], [cx + h, cy + h], [cx - h, cy + h]]],
    };
}

describe('readDepthAt', () => {
    it('returns off-track when cursor is outside every ribbon', () => {
        const r = readDepthAt({ x: 1000, y: 1000 }, [square(0, 0, 0)], []);
        expect(r.layersAtCursor).toEqual([]);
        expect(r.decorationLayers).toEqual([]);
    });

    it('returns the single layer when cursor is inside one ribbon', () => {
        const r = readDepthAt({ x: 0, y: 0 }, [square(0, 0, 0)], []);
        expect(r.layersAtCursor).toEqual([0]);
    });

    it('stacks multiple layers ascending when cursor is inside overlapping ribbons', () => {
        const r = readDepthAt({ x: 0, y: 0 }, [square(0, 0, 0, 20), square(1, 0, 0, 10)], []);
        expect(r.layersAtCursor).toEqual([0, 1]);
    });

    it('reports decoration layers within the radius', () => {
        const r = readDepthAt(
            { x: 0, y: 0 },
            [],
            [{ id: 'd', sprite: 'x', x: 5, y: 0, aboveLayer: 2 }],
            10,
        );
        expect(r.decorationLayers).toEqual([2]);
    });
});

describe('layersPresentAtX', () => {
    it('returns layers whose chunk bbox contains the X', () => {
        const regions = [square(0, 0, 0, 20), square(1, 100, 0, 20)];
        expect(layersPresentAtX(0, regions)).toEqual([0]);
        expect(layersPresentAtX(100, regions)).toEqual([1]);
        expect(layersPresentAtX(50, regions)).toEqual([]);
    });

    it('reports stacked layers when chunks of different layers overlap in X', () => {
        const regions = [square(0, 0, 0, 30), square(1, 5, 0, 10)];
        expect(layersPresentAtX(2, regions)).toEqual([0, 1]);
    });
});

describe('formatDepthReadout', () => {
    it('formats off-track', () => {
        expect(formatDepthReadout({ layersAtCursor: [], decorationLayers: [] })).toBe('off-track');
    });

    it('formats single layer', () => {
        expect(formatDepthReadout({ layersAtCursor: [0], decorationLayers: [] })).toBe('L0');
    });

    it('formats stacked layers (top first)', () => {
        expect(formatDepthReadout({ layersAtCursor: [0, 1], decorationLayers: [] }))
            .toBe('L1 ↑ over L0');
    });

    it('appends decoration layers', () => {
        expect(formatDepthReadout({ layersAtCursor: [0], decorationLayers: [2, 2, 3] }))
            .toBe('L0 · decor L2,L3');
    });
});
