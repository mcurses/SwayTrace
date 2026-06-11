/**
 * S43.1 — canvas memory summarizer (pure).
 */

import { describe, expect, it } from '@jest/globals';
import { summarizeCanvasMemory } from '../canvasMemory';

describe('summarizeCanvasMemory', () => {
    it('computes w*h*4 bytes per entry and groups by category', () => {
        const report = summarizeCanvasMemory([
            { category: 'layer', width: 1000, height: 500 },
            { category: 'layer', width: 200, height: 100 },
            { category: 'main', width: 800, height: 600 },
        ]);
        const layer = report.categories.find(c => c.category === 'layer');
        const main = report.categories.find(c => c.category === 'main');
        expect(layer).toEqual({ category: 'layer', count: 2, bytes: (1000 * 500 + 200 * 100) * 4 });
        expect(main).toEqual({ category: 'main', count: 1, bytes: 800 * 600 * 4 });
        expect(report.totalBytes).toBe((1000 * 500 + 200 * 100 + 800 * 600) * 4);
    });

    it('reports totalMB rounded to one decimal', () => {
        // 1 MiB = 262144 px at 4 B/px → 512×512.
        const report = summarizeCanvasMemory([{ category: 'x', width: 512, height: 512 }]);
        expect(report.totalMB).toBe(1.0);
    });

    it('sorts categories by bytes descending and handles empty input', () => {
        const report = summarizeCanvasMemory([
            { category: 'small', width: 10, height: 10 },
            { category: 'big', width: 1000, height: 1000 },
        ]);
        expect(report.categories.map(c => c.category)).toEqual(['big', 'small']);
        const empty = summarizeCanvasMemory([]);
        expect(empty.totalBytes).toBe(0);
        expect(empty.categories).toEqual([]);
    });

    it('honors precomputed bytes over width × height (TiledCanvas sparse grids)', () => {
        const report = summarizeCanvasMemory([
            { category: 'trails', width: 5000, height: 4000, bytes: 12345 },
        ]);
        expect(report.totalBytes).toBe(12345);
    });

    it('ignores zero-dimension entries', () => {
        const report = summarizeCanvasMemory([
            { category: 'x', width: 0, height: 100 },
            { category: 'x', width: 100, height: 100 },
        ]);
        expect(report.categories[0].count).toBe(1);
        expect(report.totalBytes).toBe(100 * 100 * 4);
    });
});
