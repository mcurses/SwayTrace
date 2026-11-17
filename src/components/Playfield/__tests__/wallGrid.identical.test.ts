import { describe, expect, it } from '@jest/globals';
import * as fs from 'fs';
import * as path from 'path';
import Vector from '../../../utils/Vector';
import { EditorPath } from '../../../editor/EditorPath';
import { chunkByLayer } from '../../../editor/LayerChunker';
import type { BezierNode } from '../../../editor/EditorState';
import { TrackLayerGeometry, type LayerCollision } from '../TrackLayerGeometry';
import { computeSignedArea, getWallHit, getWallHitFullScan, wallCandidateCount } from '../trackGeometryQueries';

/** Small deterministic generator, so a failure can be replayed. */
function rng(seed: number) {
    let s = seed >>> 0;
    return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
}

function chunkedLayers(file: string): LayerCollision[] {
    const bundle = JSON.parse(fs.readFileSync(file, 'utf8'));
    const centerPath = bundle.centerPath as BezierNode[];
    const p = new EditorPath();
    p.setNodes(centerPath);
    const samples = p.resampleWithParams(bundle.resampleN);
    const widthProfile = samples.map((_, i) => (bundle.widthProfile as number[])[Math.min(bundle.widthProfile.length - 1, i)] ?? 1);
    const result = chunkByLayer({ centerPath, samples, defaultWidth: bundle.defaultWidth, widthProfile, seamOverrides: [] });
    const geo = new TrackLayerGeometry();
    geo.setRegions(result.extraRegions);
    const out: LayerCollision[] = [];
    for (let layer = 0; layer < 4; layer++) {
        const c = geo.getCollisionForLayer(layer);
        if (c) out.push(c);
    }
    return out;
}

function legacyRing(): LayerCollision {
    const wobble = (r: number, n: number, cx: number, cy: number): number[][] => {
        const pts: number[][] = [];
        for (let i = 0; i < n; i++) {
            const a = (i / n) * Math.PI * 2;
            const rr = r * (1 + 0.15 * Math.sin(a * 5));
            pts.push([cx + Math.cos(a) * rr, cy + Math.sin(a) * rr]);
        }
        return pts;
    };
    const boundaries = [wobble(900, 240, 1500, 1200), wobble(500, 160, 1500, 1200).reverse(), wobble(120, 30, 300, 300)];
    const ringAreas = boundaries.map((b) => computeSignedArea(b));
    const outerIndex = ringAreas.reduce((m, a, i, all) => (Math.abs(a) > Math.abs(all[m]) ? i : m), 0);
    return { boundaries, ringAreas, outerIndex, inwardSign: ringAreas.map((a) => (a >= 0 ? 1 : -1)), kind: 'outerWithHoles' };
}

function allPoints(c: LayerCollision): number[][] {
    const lines = c.kind === 'ribbons' && c.walls && c.walls.length > 0 ? c.walls : c.boundaries;
    return lines.flat();
}

function compareEverywhere(c: LayerCollision, seed: number, samples: number): { hits: number; misses: number } {
    const pts = allPoints(c);
    const rand = rng(seed);
    let hits = 0, misses = 0;
    for (let k = 0; k < samples; k++) {
        // Two thirds near a wall point (where hits and corner ties live), one third anywhere.
        const anchor = pts[Math.floor(rand() * pts.length)];
        const spread = k % 3 === 0 ? 3000 : 40;
        const pos = new Vector(anchor[0] + (rand() - 0.5) * spread, anchor[1] + (rand() - 0.5) * spread);
        const half = [5, 10, 17.5, 22, 40][k % 5];
        const full = getWallHitFullScan(c, pos, half);
        const grid = getWallHit(c, pos, half);
        if (full === null) { expect(grid).toBeNull(); misses++; continue; }
        hits++;
        expect(grid).not.toBeNull();
        expect(Object.is(grid!.distance, full.distance)).toBe(true);
        expect([grid!.normalVector.x, grid!.normalVector.y]).toEqual([full.normalVector.x, full.normalVector.y]);
        expect([grid!.wallStart.x, grid!.wallStart.y, grid!.wallEnd.x, grid!.wallEnd.y])
            .toEqual([full.wallStart.x, full.wallStart.y, full.wallEnd.x, full.wallEnd.y]);
    }
    return { hits, misses };
}

const FIXTURES = path.join(__dirname, '../../../../scripts/probes/fixtures');
const bundles = [
    path.join(__dirname, 'fixtures-newTrack1337.json'),
    ...fs.readdirSync(FIXTURES).filter((f) => f.endsWith('.json')).map((f) => path.join(FIXTURES, f)),
];

describe('wall lookup through the grid returns exactly what the full scan returns (E62.2)', () => {
    it.each(bundles.map((b) => [path.basename(b), b]))('%s: every tested spot, every layer', (_name, file) => {
        let layers: LayerCollision[] = [];
        try { layers = chunkedLayers(file); } catch { layers = []; }
        if (layers.length === 0) return; // not a track bundle with a centre path
        let hits = 0;
        layers.forEach((c, i) => { hits += compareEverywhere(c, 1000 + i, 6000).hits; });
        expect(hits).toBeGreaterThan(500);
    });

    it('at least three real track bundles were compared', () => {
        const usable = bundles.filter((file) => { try { return chunkedLayers(file).length > 0; } catch { return false; } });
        expect(usable.length).toBeGreaterThanOrEqual(3);
    });

    it('legacy outer ring with islands: every tested spot', () => {
        const r = compareEverywhere(legacyRing(), 7, 20000);
        expect(r.hits).toBeGreaterThan(2000);
        expect(r.misses).toBeGreaterThan(2000);
    });

    it('odd inputs behave like the full scan: no walls, NaN, far away, a huge reach', () => {
        const empty: LayerCollision = { boundaries: [], ringAreas: [], outerIndex: 0, inwardSign: [], kind: 'ribbons' };
        expect(getWallHit(empty, new Vector(0, 0), 20)).toBeNull();
        const c = legacyRing();
        for (const [x, y, half] of [[NaN, 0, 20], [0, NaN, 20], [1e12, 1e12, 20], [1500, 1200, NaN], [1500, 1200, 0], [1500, 1200, -5], [1500, 1200, 5000], [1500, 1200, Infinity]]) {
            const full = getWallHitFullScan(c, new Vector(x, y), half);
            const grid = getWallHit(c, new Vector(x, y), half);
            expect(grid === null ? null : [grid.distance, grid.wallStart.x, grid.wallStart.y]).toEqual(full === null ? null : [full.distance, full.wallStart.x, full.wallStart.y]);
        }
    });

    it('a wall list that grows in place is picked up', () => {
        const c = legacyRing();
        const spot = new Vector(5000, 5000);
        expect(getWallHit(c, spot, 20)).toBeNull();
        c.boundaries.push([[4990, 4990], [5010, 4990], [5010, 5010], [4990, 5010]]);
        c.ringAreas.push(400); c.inwardSign.push(1);
        expect(getWallHit(c, spot, 20)).toEqual(getWallHitFullScan(c, spot, 20));
        expect(getWallHit(c, spot, 20)).not.toBeNull();
    });

    it('away from every wall no segment is tested; next to one only a handful are', () => {
        const c = legacyRing();
        const total = c.boundaries.reduce((n, b) => n + b.length, 0);
        expect(wallCandidateCount(c, new Vector(1500, 1200), 20)).toBe(0); // middle of the island
        const near = wallCandidateCount(c, new Vector(c.boundaries[0][0][0], c.boundaries[0][0][1]), 20);
        expect(near).toBeGreaterThan(0);
        expect(near).toBeLessThan(total / 10);
    });
});
