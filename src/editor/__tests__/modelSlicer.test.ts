/**
 * E45.2 — ModelSlicer orchestration with an injected fake render
 * backend. The real three.js backend is exercised by probe 25 (GL is
 * unavailable under jest); these tests pin the pure orchestration:
 * slab planning, param plumbing, color fallback, stats.
 */
import { describe, expect, it } from '@jest/globals';
import { ModelSlicer } from '../slicer/ModelSlicer';
import {
    LoadedModelInfo,
    MaskMode,
    SliceImage,
    SliceRenderBackend,
} from '../slicer/sliceTypes';
import { SliceSlab } from '../slicer/slicePlan';

const RES = 64;

/** Solid disk image: alpha 255 inside radius, colored `rgb`. */
function diskImage(radius: number, rgb: [number, number, number]): SliceImage {
    const data = new Uint8ClampedArray(RES * RES * 4);
    for (let y = 0; y < RES; y++) {
        for (let x = 0; x < RES; x++) {
            const i = (y * RES + x) * 4;
            const inside = (x + 0.5 - RES / 2) ** 2 + (y + 0.5 - RES / 2) ** 2 <= radius * radius;
            if (inside) {
                data[i] = rgb[0]; data[i + 1] = rgb[1]; data[i + 2] = rgb[2]; data[i + 3] = 255;
            }
        }
    }
    return { data, width: RES, height: RES };
}

function emptyImage(): SliceImage {
    return { data: new Uint8ClampedArray(RES * RES * 4), width: RES, height: RES };
}

interface Call { kind: 'mask' | 'color'; slab: SliceSlab; mode?: MaskMode; }

/**
 * Fake backend: per-slice mask/color images provided up front.
 * Records every render call for plumbing assertions.
 */
function fakeBackend(perSlice: { mask: SliceImage; color: SliceImage }[], info?: Partial<LoadedModelInfo>): {
    backend: SliceRenderBackend;
    calls: Call[];
    disposed: () => boolean;
} {
    const calls: Call[] = [];
    let disposed = false;
    const backend: SliceRenderBackend = {
        load: async () => ({
            triangleCount: 123,
            heightExtent: { min: 0, max: 1 },
            pxPerUnit: RES / 1.1,
            ...info,
        }),
        renderMask: (slab, mode) => {
            calls.push({ kind: 'mask', slab, mode });
            return perSlice[slab.index].mask;
        },
        renderColor: (slab) => {
            calls.push({ kind: 'color', slab });
            return perSlice[slab.index].color;
        },
        dispose: () => { disposed = true; },
    };
    return { backend, calls, disposed: () => disposed };
}

const PARAMS = {
    sliceCount: 3,
    upAxis: 'y' as const,
    flipUp: false,
    maskMode: 'crossSection' as const,
    fillHoles: false,
    detail: 1,
    minAreaPct: 0.05,
    colorMode: 'average' as const,
    satAdjust: 1,
    lightAdjust: 1,
};

describe('ModelSlicer', () => {
    it('renders one mask+color pass per slab, bottom to top, with the requested mode', async () => {
        const per = [0, 1, 2].map(i => ({ mask: diskImage(20 - i * 5, [9, 9, 9]), color: diskImage(20 - i * 5, [100, 150, 200]) }));
        const { backend, calls } = fakeBackend(per);
        const slicer = new ModelSlicer(backend);
        const result = await slicer.slice(new ArrayBuffer(0), PARAMS);

        expect(result.slices).toHaveLength(3);
        const maskCalls = calls.filter(c => c.kind === 'mask');
        expect(maskCalls).toHaveLength(3);
        expect(maskCalls.map(c => c.slab.index)).toEqual([0, 1, 2]);
        expect(maskCalls[0].mode).toBe('crossSection');
        // Cuts ascend through the height extent.
        expect(maskCalls[0].slab.cut).toBeLessThan(maskCalls[2].slab.cut);
    });

    it('extracts polygons in centered local coords with the backend color', async () => {
        const per = [{ mask: diskImage(20, [0, 0, 0]), color: diskImage(20, [200, 40, 40]) }];
        const { backend } = fakeBackend(per);
        const slicer = new ModelSlicer(backend);
        const result = await slicer.slice(new ArrayBuffer(0), { ...PARAMS, sliceCount: 1 });

        expect(result.slices[0].polygons).toHaveLength(1);
        expect(result.slices[0].fillCss).toBe('#c82828');
        // Disk of radius 20px at pxPerUnit = RES/1.1 → local radius ≈ 0.34,
        // centered: every |coord| < 0.5.
        for (const [x, y] of result.slices[0].polygons[0].outer) {
            expect(Math.abs(x)).toBeLessThan(0.5);
            expect(Math.abs(y)).toBeLessThan(0.5);
        }
    });

    it('keeps empty slabs as empty entries (layer mapping preserved)', async () => {
        const per = [
            { mask: diskImage(20, [0, 0, 0]), color: diskImage(20, [10, 200, 10]) },
            { mask: emptyImage(), color: emptyImage() },
            { mask: diskImage(8, [0, 0, 0]), color: diskImage(8, [10, 10, 200]) },
        ];
        const { backend } = fakeBackend(per);
        const result = await new ModelSlicer(backend).slice(new ArrayBuffer(0), PARAMS);
        expect(result.slices[1].polygons).toHaveLength(0);
        expect(result.slices[1].fillCss).toBeNull();
        expect(result.slices[0].polygons.length).toBeGreaterThan(0);
        expect(result.slices[2].polygons.length).toBeGreaterThan(0);
    });

    it('falls back to the nearest slice color when a covered slab has no color pixels', async () => {
        const per = [
            { mask: diskImage(20, [0, 0, 0]), color: diskImage(20, [200, 40, 40]) },
            // Mask covers pixels but the color pass came back transparent
            // (e.g. fully-transparent texture): fall back to slice 0's color.
            { mask: diskImage(15, [0, 0, 0]), color: emptyImage() },
        ];
        const { backend } = fakeBackend(per);
        const result = await new ModelSlicer(backend).slice(new ArrayBuffer(0), { ...PARAMS, sliceCount: 2 });
        expect(result.slices[1].fillCss).toBe(result.slices[0].fillCss);
        expect(result.slices[1].fillCss).toBe('#c82828');
    });

    it('plumbs fillHoles → dropHoles in silhouette mode and reports stats', async () => {
        // Annulus mask: hole must vanish when fillHoles is on.
        const data = new Uint8ClampedArray(RES * RES * 4);
        for (let y = 0; y < RES; y++) {
            for (let x = 0; x < RES; x++) {
                const d2 = (x + 0.5 - RES / 2) ** 2 + (y + 0.5 - RES / 2) ** 2;
                if (d2 <= 24 * 24 && d2 >= 10 * 10) data[(y * RES + x) * 4 + 3] = 255;
            }
        }
        for (let i = 0; i < data.length; i += 4) { data[i] = 50; data[i + 1] = 50; data[i + 2] = 50; }
        const img = { data, width: RES, height: RES };
        const per = [{ mask: img, color: img }];

        const holey = await new ModelSlicer(fakeBackend(per).backend)
            .slice(new ArrayBuffer(0), { ...PARAMS, sliceCount: 1, maskMode: 'silhouette', fillHoles: false });
        expect(holey.slices[0].polygons[0].holes).toHaveLength(1);

        const filled = await new ModelSlicer(fakeBackend(per).backend)
            .slice(new ArrayBuffer(0), { ...PARAMS, sliceCount: 1, maskMode: 'silhouette', fillHoles: true });
        expect(filled.slices[0].polygons[0].holes).toHaveLength(0);

        expect(holey.stats.triangleCount).toBe(123);
        expect(holey.stats.totalVertices).toBeGreaterThan(0);
    });
});
