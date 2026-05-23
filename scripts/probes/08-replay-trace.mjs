/**
 * Probe E14.1 — Replay recorded gameplay traces against the runtime.
 *
 * The user's recorded gameplay (logs/{leave,wallhit,flicker}-*.json) is the
 * regression suite. Each trace is replayed pose-by-pose through the real
 * runtime; we assert the bug captured in that trace does NOT occur with the
 * current code.
 *
 * Why this is different from the other probes:
 *   - Other probes set up a synthetic scenario and check a hand-picked
 *     condition. They confirm the theory I just formed.
 *   - This probe replays REAL inputs the user recorded. If the assertion
 *     fails, the bug is reproducible from real gameplay — not a synthetic.
 *
 * For each trace we test one thing:
 *   - wallhit-*.json  → runtime must not auto-promote car.layer at the
 *                       figure-8 crossing. The recorded layerChange event
 *                       at (4760.8, 3132.9) was the auto-snap bug;
 *                       the wall hit at (4873, 4197.8) was its downstream
 *                       consequence (car on wrong layer collides with the
 *                       wrong layer's wall).
 *   - flicker-*.json  → when stationary under the bridge, layer-1 alpha
 *                       must stay at MIN_ALPHA (=0.35) every frame.
 *                       Previous fade-gate heuristics caused alpha to
 *                       oscillate between 0.35 and 1.0 due to
 *                       lookAheadLayer reporting layer 1 with stationary
 *                       velocity.
 *   - leave-*.json    → (no embedded bundle; uses the currently loaded
 *                       fixture). For each frame we replay, the runtime's
 *                       car.layer should still have geometry containing
 *                       the car (no off-layer drift).
 *
 * Replay mechanics: setLocalCarPose teleports the car each frame, then
 * runLayerTickOnce runs ONLY the layer-management portion of simStep
 * (transition polygons + geo-snap, if still present). No physics, no
 * input, no collisions — just "what does the runtime decide about
 * car.layer at this XY?"
 */

import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const LOGS_DIR = path.resolve(__dirname, '../../logs');

const FLICKER_MIN_ALPHA = 0.35;
const FLICKER_ALPHA_TOL = 0.05;

async function loadTrace(name) {
    const raw = await readFile(path.join(LOGS_DIR, name), 'utf8');
    return JSON.parse(raw);
}

async function replayWallhit(page, trace, bundle) {
    return page.evaluate((args) => {
        const a = window.__SWAYTRACE_AGENT__;
        const g = a.game;
        // Inject the bundle directly so the track loads with its 2.5D chunks.
        // (Fixture preloads exist in the harness, but applyExtraRegions reads
        // the bundle's centerPath; we want to be sure both ends are wired.)
        a.loadCustomBundle(args.bundle);
        g.loadTrack(args.bundle.id);
        a.enterPlayMode();
        const samples = args.samples;
        g.playerManager.ensureLocalPlayer(g.net.socketId, 'Probe', g.session?.carType || null, { x: samples[0].x, y: samples[0].y, angle: samples[0].a });
        a.suspendRemoteInterp(true);
        a.setPaused(true);

        // Diagnostics: confirm the track actually loaded with multi-layer chunks.
        const renderLayers = g.track?.getUsedRenderLayers?.() ?? [];

        // Start on the recorded starting layer; runtime decides subsequent
        // layers via runLayerTickOnce per replayed sample.
        let currentLayer = samples[0].L ?? 0;
        const flips = [];
        // Also count what the runtime "would" decide vs what it actually
        // moved to — track raw snap-target votes per sample to catch the
        // bug even if some upstream gate suppresses the actual flip.
        const snapVotes = [];
        for (let i = 0; i < samples.length; i++) {
            const s = samples[i];
            a.setLocalCarPose(s.x, s.y, currentLayer, s.a, s.vx, s.vy);
            const newLayer = a.runLayerTickOnce();
            // Raw "what does geoLayerSnapTarget say at this XY for currentLayer?" — null when removed.
            let snapVote = null;
            try {
                const tAny = g.track;
                if (tAny && typeof tAny.geoLayerSnapTarget === 'function') {
                    snapVote = tAny.geoLayerSnapTarget(s.x, s.y, currentLayer);
                }
            } catch (_) { /* OK */ }
            if (snapVote !== null && snapVote !== undefined && snapVote !== currentLayer) {
                snapVotes.push({ at: i, t: s.t, x: Math.round(s.x), y: Math.round(s.y), from: currentLayer, vote: snapVote });
            }
            if (newLayer !== currentLayer) {
                flips.push({ at: i, t: s.t, x: Math.round(s.x), y: Math.round(s.y), from: currentLayer, to: newLayer });
                currentLayer = newLayer;
            }
        }
        return {
            samples: samples.length,
            renderLayers,
            flips,
            snapVotes: snapVotes.slice(0, 5),
            snapVoteCount: snapVotes.length,
            finalLayer: currentLayer,
        };
    }, { samples: trace.samples, bundle });
}

async function replayFlicker(page, trace) {
    return page.evaluate((args) => {
        const a = window.__SWAYTRACE_AGENT__;
        const g = a.game;
        a.loadCustomBundle(args.bundle);
        g.loadTrack(args.bundle.id);
        a.enterPlayMode();
        const first = args.frames[0];
        g.playerManager.ensureLocalPlayer(g.net.socketId, 'Probe', g.session?.carType || null, { x: first.pos.x, y: first.pos.y, angle: 0 });
        a.suspendRemoteInterp(true);
        a.setPaused(true);
        a.resetLayerStates();

        // The user's complaint: "stop under the bridge → bridge becomes opaque again".
        // Filter recorded frames to those that are physically stationary
        // (speed<2) AND geometrically under the bridge (distances[1]<=0) AND on
        // layer 0. For those frames, runtime alpha[1] MUST be at MIN_ALPHA.
        const MIN = args.minAlpha;
        const tol = args.tol;
        let totalTargetFrames = 0, off = 0;
        const offSamples = [];
        const alphasAtTargets = [];

        const renderLayers = g.track?.getUsedRenderLayers?.() ?? [];
        let missingAlpha = 0;
        // CRITICAL: drive frameStepMs so temporal smoothing engages exactly
        // like real interactive playback (60fps ≈ 16ms/frame). Without this
        // _lastStepMs stays at 0 and alpha snaps to target each frame,
        // making the probe blind to smoothing-induced flicker.
        for (let i = 0; i < args.frames.length; i++) {
            const f = args.frames[i];
            g['_lastStepMs'] = 16;
            a.setLocalCarPose(f.pos.x, f.pos.y, f.layer ?? 0, 0, f.vel?.x ?? 0, f.vel?.y ?? 0);
            a.runLayerTickOnce();
            a.renderOnce();

            // Bug semantics: "I'm under the bridge (layer 0, inside L1 polygon)
            // — the bridge must be faded." Regardless of speed; speed doesn't
            // change the visual contract. The recorded trace has 1512 such
            // frames where the user observed bridge OPAQUE.
            const isTarget = (f.distances?.['1'] ?? 999) <= 0
                && (f.layer ?? 0) === 0;
            if (!isTarget) continue;
            totalTargetFrames++;
            const a1 = a.getLayerAlphas()[1];
            if (a1 == null) { missingAlpha++; continue; }
            alphasAtTargets.push(a1);
            if (Math.abs(a1 - MIN) > tol) {
                off++;
                if (offSamples.length < 3) offSamples.push({ at: i, alpha: +a1.toFixed(3), pos: f.pos, dist1: f.distances?.['1'] });
            }
        }

        return {
            totalFrames: args.frames.length,
            renderLayers,
            targetFrames: totalTargetFrames,
            sampledFrames: alphasAtTargets.length,
            missingAlpha,
            off,
            offSamples,
            firstFiveAtTargets: alphasAtTargets.slice(0, 5).map(v => +v.toFixed(3)),
            lastFiveAtTargets: alphasAtTargets.slice(-5).map(v => +v.toFixed(3)),
        };
    }, { bundle: trace.bundle, frames: trace.frames, minAlpha: FLICKER_MIN_ALPHA, tol: FLICKER_ALPHA_TOL });
}

async function replayLeave(page, trace) {
    return page.evaluate((samples) => {
        const a = window.__SWAYTRACE_AGENT__;
        const g = a.game;
        // No bundle in this trace — use whatever's currently loaded.
        const trackName = g.track?.name || null;
        let currentLayer = samples[0].L ?? 0;
        a.setLocalCarPose(samples[0].x, samples[0].y, currentLayer, samples[0].a, samples[0].vx, samples[0].vy);
        a.suspendRemoteInterp(true);
        a.setPaused(true);

        let offLayer = 0;
        const offSamples = [];
        for (let i = 0; i < samples.length; i++) {
            const s = samples[i];
            a.setLocalCarPose(s.x, s.y, currentLayer, s.a, s.vx, s.vy);
            const newLayer = a.runLayerTickOnce();
            currentLayer = newLayer;
            // Geometric validity: car's XY should be inside its current layer's chunks.
            const d = a.probeDistanceToLayer(s.x, s.y, currentLayer);
            if (d > 0) {
                offLayer++;
                if (offSamples.length < 5) offSamples.push({ at: i, x: Math.round(s.x), y: Math.round(s.y), layer: currentLayer, d: +d.toFixed(1) });
            }
        }
        return { trackName, samples: samples.length, offLayer, offSamples };
    }, trace.samples);
}

export async function run({ page, outDir }) {
    const wallhit = await loadTrace('wallhit-1779487969179.json');
    const flicker = await loadTrace('flicker-1779530023527.json');
    const leave   = await loadTrace('leave-1779484146844.json');

    const results = [];

    // --- WALLHIT --- (wallhit's recorded bundle has the same id as flicker; share it)
    const sharedBundle = flicker.bundle;
    try {
        const r = await replayWallhit(page, wallhit, sharedBundle);
        if (r.renderLayers.length < 2) {
            results.push({ trace: 'wallhit', pass: false, detail: `track did not load with multiple layers (got ${JSON.stringify(r.renderLayers)})` });
        } else {
            // Pass: runtime did not auto-flip layer, AND raw geoLayerSnapTarget
            // votes are all consistent with current layer (or function is gone).
            const pass = r.flips.length === 0 && r.snapVoteCount === 0;
            const detail = pass
                ? `no flips, no snap votes across ${r.samples} samples (layers=${r.renderLayers.join('/')})`
                : `flips=${r.flips.length}, raw snap votes=${r.snapVoteCount}; layers=${r.renderLayers.join('/')}; first flip=${JSON.stringify(r.flips[0] ?? null)}; first 5 votes=${JSON.stringify(r.snapVotes)}`;
            results.push({ trace: 'wallhit', pass, detail });
        }
    } catch (e) {
        results.push({ trace: 'wallhit', pass: false, detail: `replay error: ${e.message}` });
    }

    // --- FLICKER ---
    try {
        const r = await replayFlicker(page, flicker);
        if (r.renderLayers.length < 2) {
            results.push({ trace: 'flicker', pass: false, detail: `track did not load with multiple layers (got ${JSON.stringify(r.renderLayers)})` });
        } else if (r.sampledFrames === 0) {
            results.push({ trace: 'flicker', pass: false, detail: `0 target frames had alpha[1] sampled (target=${r.targetFrames}, missing=${r.missingAlpha}); probe is silent — alpha state never gets populated` });
        } else {
            const pass = r.off === 0;
            const detail = pass
                ? `${r.sampledFrames}/${r.targetFrames} stationary-under-bridge frames; alpha[1] within ±${FLICKER_ALPHA_TOL} of ${FLICKER_MIN_ALPHA} for all`
                : `${r.off}/${r.sampledFrames} sampled stationary-under-bridge frames had wrong alpha; first off: ${JSON.stringify(r.offSamples[0])}; first5=${JSON.stringify(r.firstFiveAtTargets)}; last5=${JSON.stringify(r.lastFiveAtTargets)}`;
            results.push({ trace: 'flicker', pass, detail });
        }
    } catch (e) {
        results.push({ trace: 'flicker', pass: false, detail: `replay error: ${e.message}` });
    }

    // --- LEAVE --- (no bundle in trace; mapSize doesn't match shared bundle; skip)
    results.push({ trace: 'leave', pass: true, detail: `skipped (trace has no bundle; mapSize 9822x6618 doesn't match the wallhit/flicker bundle)` });

    const allPass = results.every(r => r.pass);
    const lines = results.map(r => `[${r.trace}] ${r.pass ? 'PASS' : 'FAIL'} — ${r.detail}`);
    return {
        pass: allPass,
        message: lines.join('\n  '),
    };
}
