import { describe, expect, it } from '@jest/globals';
import Track from '../Track';
import { chunkByLayer } from '../../../editor/LayerChunker';
import { LayerTransitionController } from '../../../race/LayerTransitionController';
import { BezierNode } from '../../../editor/EditorState';
import Vector from '../../../utils/Vector';

/**
 * Regression: the user's "SnakesLadders" track (logs/0522-1727 dump)
 * is a self-crossing closed loop with **every node on layer 0**. Until
 * now the chunker bailed early for non-layered tracks, falling back to
 * the legacy single-loop bounds — which sanitizeRing mangles at the
 * self-intersection, exactly the P008 figure-8 bug. Result in-game:
 * "glitching through walls".
 *
 * This test uses an 8-node fixture that approximates the topology
 * (winding closed loop that crosses itself once) — short enough to
 * keep the test fast but with the same shape signature.
 */

function node(id: string, x: number, y: number): BezierNode {
    return { id, x, y, type: 'smooth', layer: 0 };
}

function makeSelfCrossingLoop(): BezierNode[] {
    // 8 nodes tracing a path that crosses itself around the centre.
    return [
        node('a', 0, 0),
        node('b', 300, 100),
        node('c', 600, 0),
        node('d', 300, 400),   // dive down through the middle
        node('e', 0, 300),
        node('f', 100, 100),   // back through middle, crossing the b-c span
        node('g', 400, 200),
        node('h', 200, -100),
    ];
}

function resampleLoop(nodes: BezierNode[], n = 128) {
    const samples: { x: number; y: number; t: number; sFrac: number }[] = [];
    const N = nodes.length;
    for (let i = 0; i < n; i++) {
        const sFrac = i / n;
        const idx = Math.min(N - 1, Math.floor(sFrac * N));
        const seg = sFrac * N - idx;
        const a = nodes[idx];
        const b = nodes[(idx + 1) % N];
        samples.push({ x: a.x + (b.x - a.x) * seg, y: a.y + (b.y - a.y) * seg, t: 0, sFrac });
    }
    return samples;
}

function makeCar(x: number, y: number) {
    return {
        position: new Vector(x, y),
        angle: 0,
        layer: 0,
        carType: { dimensions: { length: 20, width: 12 } },
        velocity: new Vector(0, 0),
    };
}

describe('flat self-crossing closed loop — must NOT glitch through walls', () => {
    const centerPath = makeSelfCrossingLoop();
    const samples = resampleLoop(centerPath, 128);
    const widthProfile = samples.map(() => 1);

    it('chunker emits a region for a flat (no layered nodes) track', () => {
        const r = chunkByLayer({
            centerPath, samples, defaultWidth: 60, widthProfile, seamOverrides: [],
        });
        // After the fix, chunked is true and at least one region exists,
        // even when every node is on layer 0.
        expect(r.chunked).toBe(true);
        expect(r.extraRegions.length).toBeGreaterThanOrEqual(1);
        for (const reg of r.extraRegions) {
            expect(reg.layer).toBe(0);
            expect(reg.strokes).toBeDefined();
            expect(reg.strokes!.length).toBe(2);
        }
    });

    it('car driven along the centerline: false hits are local to self-crossings only', () => {
        const { extraRegions } = chunkByLayer({
            centerPath, samples, defaultWidth: 60, widthProfile, seamOverrides: [],
        });
        const stubCtx: any = { canvas: { width: 1, height: 1 } };
        const track = new Track('flat-cross', stubCtx, { width: 1000, height: 1000 }, [[]]);
        track.setSuppressPrimary(true);
        track.setExtraRegions(extraRegions);
        const hits: number[] = [];
        for (let i = 0; i < samples.length; i += 2) {
            const s = samples[i];
            const hit = track.getWallHit(makeCar(s.x, s.y));
            if (hit) hits.push(i);
        }
        // Flat self-crossing centerlines necessarily report SOME wall hits
        // at the crossing (the other pass's wall is geometrically inside
        // the local centerline). Cap at 15% — the rest must be clear.
        if (hits.length > samples.length * 0.15) {
            console.log('false hits at sample indices:', hits);
        }
        expect(hits.length).toBeLessThanOrEqual(samples.length * 0.15);
    });

    it('GLITCH-THROUGH GUARD: car offset past wall on either side gets a hit', () => {
        // The user's reported bug ("glitching through walls") is when the
        // car is offset off the centerline by more than halfWidth and
        // getWallHit returns NULL — meaning no wall to bounce off, the
        // car keeps going into the void. After P017, the chunker always
        // emits at least one region, so the open-polyline walls exist
        // along the entire centerline. At least 80% of probed offset
        // positions must report SOME hit. The remaining ≤ 20% slack
        // covers self-overlap regions where the local centerline is
        // close to another pass and offset radius falls in the gap.
        const { extraRegions } = chunkByLayer({
            centerPath, samples, defaultWidth: 60, widthProfile, seamOverrides: [],
        });
        const stubCtx: any = { canvas: { width: 1, height: 1 } };
        const track = new Track('flat-cross', stubCtx, { width: 1000, height: 1000 }, [[]]);
        track.setSuppressPrimary(true);
        track.setExtraRegions(extraRegions);
        let probed = 0;
        let hits = 0;
        for (let i = 0; i < samples.length; i += 2) {
            const s = samples[i];
            const prev = samples[(i - 1 + samples.length) % samples.length];
            const next = samples[(i + 1) % samples.length];
            const tx = next.x - prev.x, ty = next.y - prev.y;
            const tLen = Math.hypot(tx, ty);
            if (tLen === 0) continue;
            const utx = tx / tLen, uty = ty / tLen;
            for (const sign of [+1, -1]) {
                probed++;
                const px = -uty * sign;
                const py = utx * sign;
                const offset = 30 + 4;
                const hit = track.getWallHit(makeCar(s.x + px * offset, s.y + py * offset));
                if (hit) hits++;
            }
        }
        expect(probed).toBeGreaterThan(samples.length / 2);
        expect(hits / probed).toBeGreaterThan(0.8);
    });
});
