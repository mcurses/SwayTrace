import { describe, expect, it } from '@jest/globals';
import Track from '../Track';
import { chunkByLayer } from '../../../editor/LayerChunker';
import { BezierNode } from '../../../editor/EditorState';

// Path2D doesn't exist in jsdom-less node; stub it just enough for draw().
(globalThis as any).Path2D = class {
    moveTo() {}
    lineTo() {}
    bezierCurveTo() {}
    closePath() {}
};

/**
 * P016 — verify the new drop-shadow pass paints under higher-layer
 * ribbons. Catches the case where layer-1+ regions render without a
 * shadow (no visible "above" cue at crossings).
 */

function makeRecordingCtx(w = 1000, h = 1000) {
    const calls: { op: string; args?: unknown[]; fill?: string }[] = [];
    let currentFill = '';
    const ctx: any = {
        calls,
        canvas: { width: w, height: h },
        get fillStyle() { return currentFill; },
        set fillStyle(v: string) { currentFill = v; },
        strokeStyle: '',
        lineWidth: 1,
        lineJoin: '',
        lineCap: '',
        clearRect: (...a: unknown[]) => calls.push({ op: 'clearRect', args: a }),
        save: () => calls.push({ op: 'save' }),
        restore: () => calls.push({ op: 'restore' }),
        translate: (...a: unknown[]) => calls.push({ op: 'translate', args: a }),
        beginPath: () => calls.push({ op: 'beginPath' }),
        moveTo: (...a: unknown[]) => calls.push({ op: 'moveTo', args: a }),
        lineTo: (...a: unknown[]) => calls.push({ op: 'lineTo', args: a }),
        bezierCurveTo: (...a: unknown[]) => calls.push({ op: 'bezierCurveTo', args: a }),
        closePath: () => calls.push({ op: 'closePath' }),
        fill: (...a: unknown[]) => calls.push({ op: 'fill', args: a, fill: currentFill }),
        stroke: (...a: unknown[]) => calls.push({ op: 'stroke', args: a }),
    };
    return ctx as any;
}

function fig8Bundle() {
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
    const samples = Array.from({ length: 128 }, (_, i) => {
        const sFrac = i / 128;
        const ni = Math.min(N - 1, Math.floor(sFrac * N));
        const seg = sFrac * N - ni;
        const a = centerPath[ni];
        const b = centerPath[(ni + 1) % N];
        return { x: a.x + (b.x - a.x) * seg, y: a.y + (b.y - a.y) * seg, t: 0, sFrac };
    });
    return { centerPath, samples, widthProfile: samples.map(() => 1) };
}

describe('Track.draw — drop shadow under higher-layer ribbons', () => {
    it('layer-0 chunks render WITHOUT a translate-shadow-restore pre-pass', () => {
        // Build a track with ONLY layer-0 chunks (no bridges).
        const stubCtx: any = { canvas: { width: 1, height: 1 } };
        const track = new Track('flat', stubCtx, { width: 1000, height: 1000 }, [[]]);
        track.setSuppressPrimary(true);
        track.setExtraRegions([
            { layer: 0, boundaries: [[[0, 0], [100, 0], [100, 100], [0, 100]]] },
        ]);
        const ctx = makeRecordingCtx();
        track.draw(ctx);
        // No translate calls means no shadow pass for layer 0.
        const translates = ctx.calls.filter((c: any) => c.op === 'translate');
        expect(translates.length).toBe(0);
    });

    it('layer-1+ chunks render WITH a translate-shadow-restore pre-pass', () => {
        const { centerPath, samples, widthProfile } = fig8Bundle();
        const { extraRegions } = chunkByLayer({
            centerPath, samples, defaultWidth: 60, widthProfile, seamOverrides: [],
        });
        const stubCtx: any = { canvas: { width: 1, height: 1 } };
        const track = new Track('fig8', stubCtx, { width: 1000, height: 1000 }, [[]]);
        track.setSuppressPrimary(true);
        track.setExtraRegions(extraRegions);
        const ctx = makeRecordingCtx();
        track.draw(ctx);
        // Two non-zero layers (1 and 2) → at least two save/translate/fill/restore sequences.
        const saves = ctx.calls.filter((c: any) => c.op === 'save').length;
        const translates = ctx.calls.filter((c: any) => c.op === 'translate').length;
        const restores = ctx.calls.filter((c: any) => c.op === 'restore').length;
        expect(saves).toBeGreaterThanOrEqual(2);
        expect(translates).toBeGreaterThanOrEqual(2);
        expect(restores).toBeGreaterThanOrEqual(2);
        // At least one fill uses the semi-transparent shadow colour.
        const shadowFills = ctx.calls.filter((c: any) => c.op === 'fill' && /rgba\(0,0,0,0\.\d+\)/.test(c.fill ?? ''));
        expect(shadowFills.length).toBeGreaterThanOrEqual(2);
    });
});
