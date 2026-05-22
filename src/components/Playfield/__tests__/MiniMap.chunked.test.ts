import { describe, expect, it } from '@jest/globals';
import Track from '../Track';
import MiniMap from '../MiniMap';
import { chunkByLayer } from '../../../editor/LayerChunker';
import { BezierNode } from '../../../editor/EditorState';

/**
 * The MiniMap was reportedly empty for figure-8 tracks even after P014.
 * This test runs the full data flow (chunker → track.setExtraRegions →
 * track.setSuppressPrimary → miniMap.initBackground) against a recording
 * canvas context and verifies the minimap actually issues fill() and
 * stroke() calls for the chunked geometry.
 */

interface RecordingCtx {
    calls: { op: string; args?: unknown[] }[];
    canvas: { width: number; height: number };
    fillStyle: string;
    strokeStyle: string;
    lineWidth: number;
}

function makeRecordingCtx(w = 200, h = 150): RecordingCtx & CanvasRenderingContext2D {
    const calls: { op: string; args?: unknown[] }[] = [];
    const ctx: any = {
        calls,
        canvas: { width: w, height: h },
        fillStyle: '',
        strokeStyle: '',
        lineWidth: 1,
        clearRect: (...a: unknown[]) => calls.push({ op: 'clearRect', args: a }),
        beginPath: () => calls.push({ op: 'beginPath' }),
        moveTo: (...a: unknown[]) => calls.push({ op: 'moveTo', args: a }),
        lineTo: (...a: unknown[]) => calls.push({ op: 'lineTo', args: a }),
        closePath: () => calls.push({ op: 'closePath' }),
        fill: (...a: unknown[]) => calls.push({ op: 'fill', args: a }),
        stroke: (...a: unknown[]) => calls.push({ op: 'stroke', args: a }),
    };
    return ctx;
}

function makeFig8Bundle() {
    const N = 16;
    const R = 400;
    const centerPath: BezierNode[] = Array.from({ length: N }, (_, i) => {
        const t = (i * 2 * Math.PI) / N;
        const denom = 1 + Math.sin(t) ** 2;
        return {
            id: `n${i}`,
            x: (R * Math.cos(t)) / denom,
            y: (R * Math.sin(t) * Math.cos(t)) / denom,
            type: 'smooth' as const,
            layer: 0,
        };
    });
    [3, 4, 5].forEach(i => { centerPath[i].layer = 2; });
    [11, 12, 13].forEach(i => { centerPath[i].layer = 1; });
    const samples = Array.from({ length: 256 }, (_, i) => {
        const sFrac = i / 256;
        const ni = Math.min(N - 1, Math.floor(sFrac * N));
        const seg = sFrac * N - ni;
        const a = centerPath[ni];
        const b = centerPath[(ni + 1) % N];
        return { x: a.x + (b.x - a.x) * seg, y: a.y + (b.y - a.y) * seg, t: 0, sFrac };
    });
    return { centerPath, samples, widthProfile: samples.map(() => 1) };
}

describe('MiniMap rendering for chunked tracks', () => {
    function buildChunkedTrack() {
        const { centerPath, samples, widthProfile } = makeFig8Bundle();
        const { extraRegions } = chunkByLayer({
            centerPath,
            samples,
            defaultWidth: 60,
            widthProfile,
            seamOverrides: [],
        });
        const stubCtx: any = { canvas: { width: 1, height: 1 } };
        const track = new Track('test', stubCtx, { width: 1000, height: 1000 }, [[]]);
        track.setSuppressPrimary(true);
        track.setExtraRegions(extraRegions);
        return { track, regionCount: extraRegions.length };
    }

    it('Track exposes the chunked geometry via the read-only getters', () => {
        const { track, regionCount } = buildChunkedTrack();
        expect(track.isPrimarySuppressed()).toBe(true);
        const ribbons = track.getExtraBoundariesForRender();
        const strokes = track.getExtraStrokesForRender();
        expect(ribbons.length).toBe(regionCount);
        expect(strokes.length).toBe(regionCount);
        for (let i = 0; i < ribbons.length; i++) {
            expect(ribbons[i].length).toBeGreaterThan(0);
            expect(ribbons[i][0].length).toBeGreaterThan(2);
            expect(strokes[i]).toBeDefined();
            expect(strokes[i]!.length).toBe(2); // outer + inner per chunk
        }
    });

    it('initBackground issues fill() AND stroke() calls for every chunked ribbon', () => {
        const { track, regionCount } = buildChunkedTrack();
        const ctx = makeRecordingCtx();
        const miniMap = new MiniMap({
            offscreenCtx: ctx,
            track,
            maxWidth: 200,
            position: { x: 0, y: 0 },
        });
        miniMap.initBackground(ctx);
        const fills = ctx.calls.filter(c => c.op === 'fill').length;
        const strokes = ctx.calls.filter(c => c.op === 'stroke').length;
        // One fill per chunk ring, two strokes per chunk (outer + inner).
        expect(fills).toBe(regionCount);
        expect(strokes).toBe(regionCount * 2);
    });

    it('coordinates land INSIDE the offscreen canvas (does NOT add position)', () => {
        const { track } = buildChunkedTrack();
        // mapSize 1000×1000, scale = maxWidth/mapSize.width = 200/1000 = 0.2.
        // World coords for the fig-8 span roughly (-400..+400, -130..+130)
        // in editor units. After × 0.2 scale: (-80..+80, -26..+26).
        //
        // The bug we're guarding against: P014 mistakenly added
        // `position.x/y` here, shifting every coord off the offscreen canvas
        // when position was non-zero. With position=(500,400) and scale=0.2
        // every offscreen coord would land at ~(420..580, 374..426) —
        // visible only because of the no-clip canvas spec, but completely
        // wrong relative to the offscreen canvas which is only 200×200 px.
        const ctx = makeRecordingCtx(200, 200);
        const miniMap = new MiniMap({
            offscreenCtx: ctx,
            track,
            maxWidth: 200,
            // Non-zero position — would shift coords off-canvas if the bug
            // came back.
            position: { x: 500, y: 400 },
        });
        miniMap.initBackground(ctx);
        const drawCalls = ctx.calls.filter(c => c.op === 'moveTo' || c.op === 'lineTo');
        expect(drawCalls.length).toBeGreaterThan(0);
        // Coords must be in the offscreen canvas's coordinate space (centred
        // on the world origin, scaled), NOT shifted by `position`.
        for (const call of drawCalls) {
            const [x, y] = call.args as [number, number];
            // Allow generous bounds since the fig-8 centerline straddles 0.
            // The point is: NOT 500/400+ — that's the bug we caught.
            expect(Math.abs(x)).toBeLessThan(150);
            expect(Math.abs(y)).toBeLessThan(150);
        }
    });

    it('initBackground uses the high-contrast fill (visible against the dark panel)', () => {
        const { track } = buildChunkedTrack();
        const ctx = makeRecordingCtx();
        const miniMap = new MiniMap({
            offscreenCtx: ctx,
            track,
            maxWidth: 200,
            position: { x: 0, y: 0 },
        });
        miniMap.initBackground(ctx);
        // fillStyle is set to a brightish grey BEFORE the first fill.
        expect(ctx.fillStyle).toMatch(/40,\s*40,\s*40/);
    });

    it('legacy (non-chunked) path is preserved when suppressPrimary is false', () => {
        const stubCtx: any = { canvas: { width: 1, height: 1 } };
        const track = new Track('legacy', stubCtx, { width: 1000, height: 1000 }, [[
            [0, 0], [100, 0], [100, 100], [0, 100],
        ]]);
        // No setSuppressPrimary call → false by default.
        const ctx = makeRecordingCtx();
        const miniMap = new MiniMap({
            offscreenCtx: ctx,
            track,
            maxWidth: 200,
            position: { x: 0, y: 0 },
        });
        miniMap.initBackground(ctx);
        // Should still have hit the legacy drawPolylineShape path (some
        // moveTo + lineTo or stroke calls). Track.suppressPrimary is false.
        expect(track.isPrimarySuppressed()).toBe(false);
        const hasDrawCalls = ctx.calls.some(c => c.op === 'moveTo' || c.op === 'stroke' || c.op === 'fill');
        expect(hasDrawCalls).toBe(true);
    });
});
