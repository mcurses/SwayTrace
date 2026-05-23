/**
 * Probe: E13 regression. When the player is driving ON a bridge and
 * emits trail stamps, those trails MUST be visible in the composite
 * canvas. User reported "no trails visible at all" when on the bridge.
 *
 * Strategy: pick a known layer-1 sample, drive a fake path through it
 * with bright distinctive trail color, render frames, then sample the
 * composite pixel at the stamp XY. It must show the trail color, NOT
 * the bare road grey.
 */

const TRACK_ID = 'custom_qceju9r0v';
const TRAIL_RGB = { r: 255, g: 0, b: 200 }; // hot pink, very off-road-grey

export async function run({ page, outDir }) {
    const out = await page.evaluate((args) => {
        const { trackId } = args;
        const a = window.__SWAYTRACE_AGENT__;
        const g = a.game;
        g.loadTrack(trackId);
        a.enterPlayMode();
        const lp = g.playerManager.ensureLocalPlayer(g.net.socketId, 'Probe', g.session?.carType || null, { x: 0, y: 0, angle: 0 });

        a.suspendRemoteInterp(true);
        a.setPaused(true);

        const samples = g.track['centerlineSamples'];
        const annotations = g.track['centerlineAnnotations'];

        // Pick a l1Window of layer-1 samples in the middle of the bridge span.
        const l1Indices = annotations.map((x, i) => x.layer === 1 ? i : -1).filter(i => i >= 0);
        if (l1Indices.length < 6) return { error: 'not enough layer-1 samples' };
        const midIdx = l1Indices[Math.floor(l1Indices.length / 2)];
        const l1Window = l1Indices.slice(Math.max(0, l1Indices.indexOf(midIdx) - 5), l1Indices.indexOf(midIdx) + 5);

        // Drive a path of pink stamps along these layer-1 samples.
        const path = l1Window.map(i => ({
            x: samples[i].x, y: samples[i].y, layer: 1,
            // Convert RGB → HSB roughly via channel-by-channel mapping in the stamp dict
            // (drawStamp uses h/s/b so we approximate hot pink via h=320 s=1 b=1).
            // HSLColor.toCSS uses hsla(h, s%, b%, a) — s/b are PERCENTAGES not 0-1.
            stampColor: { h: 320, s: 95, b: 55, a: 1 },
        }));
        const driveResult = a.simulateDrive(path, { forceRender: true });

        // Now settle the car on the mid of the bridge span, render a bunch of frames,
        // then sample composite pixels at every stamp location.
        const mid = samples[midIdx];
        a.setLocalCarPose(mid.x, mid.y, 1, 0, 1, 0);
        a.setCameraTarget(mid.x, mid.y);
        for (let f = 0; f < 60; f++) a.renderOnce();

        const compositePixels = path.map(p => ({
            x: Math.round(p.x), y: Math.round(p.y),
            pixel: a.samplePixelComposite(p.x, p.y),
        }));
        const trailsCanvasPixels = path.map(p => ({
            x: Math.round(p.x), y: Math.round(p.y),
            pixel: a.samplePixelTrails(1, p.x, p.y),
        }));
        const layer1Alpha = a.getLayerAlphas()[1] ?? null;
        const compositePng = a.dumpComposite();
        const trailsLayer1Png = a.dumpTrailsCanvas(1);

        return {
            driveResult,
            l1Window,
            midIdx,
            layer1Alpha,
            compositePixels,
            trailsCanvasPixels,
            compositePng,
            trailsLayer1Png,
        };
    }, { trackId: TRACK_ID });

    if (out.error) return { pass: false, message: out.error };

    const fs = await import('node:fs/promises');
    const path = await import('node:path');
    const writePng = (name, dataUrl) => {
        if (!dataUrl) return;
        const b64 = dataUrl.replace(/^data:image\/png;base64,/, '');
        return fs.writeFile(path.join(outDir, name), Buffer.from(b64, 'base64'));
    };
    await writePng('02-trails-visible-on-bridge.composite.png', out.compositePng);
    await writePng('02-trails-visible-on-bridge.trails-layer1.png', out.trailsLayer1Png);

    // The trail is hot pink-ish. After painting + small wash, the trail pixel should still
    // have a noticeable red+blue component vs the bare road grey (60,60,60).
    // Criterion: at least one stamp location's composite pixel has (R > 100 AND B > 80).
    const visibleHits = out.compositePixels.filter(p => p.pixel && p.pixel.r > 100 && p.pixel.b > 80);
    const message = `layer1 alpha=${out.layer1Alpha?.toFixed(2)}, ${visibleHits.length}/${out.compositePixels.length} stamp pixels carry trail color in composite. trails(1)-canvas samples: ${out.trailsCanvasPixels.map(p => p.pixel ? `(${p.pixel.r},${p.pixel.g},${p.pixel.b}/${p.pixel.a})` : 'null').slice(0,3).join(', ')}`;
    if (visibleHits.length === 0) {
        return { pass: false, message: `NO trail color visible on bridge composite. ${message}` };
    }
    return { pass: true, message };
}
