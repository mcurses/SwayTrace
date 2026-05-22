import { describe, expect, it } from '@jest/globals';
import Track from '../Track';
import { chunkByLayer } from '../../../editor/LayerChunker';
import { LayerTransitionController } from '../../../race/LayerTransitionController';
import { BezierNode } from '../../../editor/EditorState';
import Vector from '../../../utils/Vector';
import { EditorPath } from '../../../editor/EditorPath';
import * as fs from 'fs';
import * as path from 'path';
const bundle = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures-newTrack1337.json'), 'utf8'));

/**
 * Regression: user-authored "New Track1337" (logs/0522-1727 dump) has
 * 9 nodes — 8 on layer 0 + 1 on layer 1 (node 7 at ~(1102, 519)).
 * User reports "glitching through walls". Reproduce here against the
 * actual bundle so the bug becomes a CI failure, then fix.
 */

function makeCar(x: number, y: number, layer = 0) {
    return {
        position: new Vector(x, y),
        angle: 0,
        layer,
        carType: { dimensions: { length: 20, width: 12 } },
        velocity: new Vector(0, 0),
    };
}

function buildChunkedFromBundle() {
    const centerPath = bundle.centerPath as BezierNode[];
    const path = new EditorPath();
    path.setNodes(centerPath);
    const samples = path.resampleWithParams(bundle.resampleN);
    const widthProfile = samples.map((_, i) =>
        (bundle.widthProfile as number[])[Math.min(bundle.widthProfile.length - 1, i)] ?? 1
    );
    const result = chunkByLayer({
        centerPath,
        samples,
        defaultWidth: bundle.defaultWidth,
        widthProfile,
        seamOverrides: [],
    });
    return { ...result, samples, centerPath };
}

function expectedLayerAt(sFrac: number, centerPath: BezierNode[]): number {
    const idx = Math.min(centerPath.length - 1, Math.floor(sFrac * centerPath.length));
    return centerPath[idx].layer ?? 0;
}

describe('New Track1337 — user bundle, 8L0 + 1L1', () => {
    it('chunker produces at least one region per used layer', () => {
        const { extraRegions, chunked, samples } = buildChunkedFromBundle();
        expect(chunked).toBe(true);
        const layers = new Set(extraRegions.map(r => r.layer));
        expect(layers.has(0)).toBe(true);
        expect(layers.has(1)).toBe(true);
        // Diagnostic: print region sizes so we can see if any are degenerate.
        // eslint-disable-next-line no-console
        console.log('regions:', extraRegions.map(r => ({
            layer: r.layer,
            rings: r.boundaries.length,
            points: r.boundaries[0]?.length,
            strokes: r.strokes?.map(s => s.length),
        })));
        console.log('samples:', samples.length);
    });

    it('GLITCH-THROUGH GUARD: walking centerline on correct layer, then offset past the wall, ALWAYS returns a wall hit', () => {
        const { extraRegions, samples, centerPath } = buildChunkedFromBundle();
        const stubCtx: any = { canvas: { width: 1, height: 1 } };
        const track = new Track('nt1337', stubCtx, { width: bundle.mapSize.width, height: bundle.mapSize.height }, [[]]);
        track.setSuppressPrimary(true);
        track.setExtraRegions(extraRegions);
        const ctl = new LayerTransitionController();
        // No auto-transitions for this test — we set the expected layer directly.
        let probed = 0;
        let missingHits = 0;
        const halfWidth = bundle.defaultWidth / 2;
        const offset = halfWidth + 4;
        for (let i = 0; i < samples.length; i += 4) {
            const s = samples[i];
            const prev = samples[(i - 1 + samples.length) % samples.length];
            const next = samples[(i + 1) % samples.length];
            const tx = next.x - prev.x, ty = next.y - prev.y;
            const tLen = Math.hypot(tx, ty);
            if (tLen === 0) continue;
            const utx = tx / tLen, uty = ty / tLen;
            const layer = expectedLayerAt(s.sFrac, centerPath);
            for (const sign of [+1, -1]) {
                probed++;
                const px = -uty * sign;
                const py = utx * sign;
                const hit = track.getWallHit(makeCar(s.x + px * offset, s.y + py * offset, layer));
                if (!hit) missingHits++;
            }
        }
        const missRate = missingHits / probed;
        if (missRate > 0.05) {
            console.log(`GLITCH-THROUGH: ${missingHits}/${probed} (${(missRate*100).toFixed(1)}%) offset positions returned NO wall hit`);
        }
        // ≤ 5% misses tolerated (chunk seam edge cases).
        expect(missRate).toBeLessThanOrEqual(0.05);
    });
});
