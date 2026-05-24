/**
 * Probe E18.4 — Ramp tilt evaluation harness.
 *
 * Purpose: give me a deterministic ramp environment I can iterate on
 * without asking the user to describe / annotate screenshots. The user
 * has flagged a specific class of artifact:
 *
 *   "Leftover borders of the upper road section that extend into the
 *    lower-track / ramp area"
 *
 * = the HIGH chunk's wall stroke + drop shadow + chunker-overlap
 *   road fill, leaking into screen space the LOW road occupies. The
 *   carve was supposed to subsume those; the harness has to show
 *   whether it actually does.
 *
 * Setup:
 *   - `ramp-eval` fixture: a 9-node oval, left half layer 0, right
 *     half layer 2, with one ramp at the top (n2 → n3) and one at
 *     the bottom (n7 → n8). No mountains, no decorations — every
 *     visible pixel is something we render.
 *
 * Per ramp, the probe captures FIVE camera angles to make sure we
 * see the artifact from the user's complaint angle, not just a top-
 * down view of the seam:
 *
 *     approach-low  : camera centred on the LOW road just before the
 *                     seam (matches the user's screenshots where the
 *                     leftover bleeds toward camera-side LOW area)
 *     enter         : camera + car at the LOW-side of the ramp polygon
 *     mid           : camera at the seam centre
 *     exit          : camera + car at the HIGH-side of the ramp polygon
 *     approach-high : camera centred on the HIGH road just past
 *
 * For every angle:
 *   - takes a PNG screenshot
 *   - records the four warped screen vertices (so I can verify the
 *     warp lands where the chunk geometry says it should)
 *   - samples the composite ctx at a strip of pixels OUTSIDE the
 *     warp's projected footprint but inside the chunker's overlap
 *     band, on both the LOW canvas and the HIGH canvas. Any non-
 *     transparent pixel here means the carve missed leftover content.
 *
 * Output (under agent-docs/visual-probes/ramp-eval/):
 *   - <seamId>-<angle>.png         per-angle screenshot
 *   - <seamId>-diag.json           ramp metadata (polygon, ext, factors)
 *   - leftover-samples.json        per-angle pixel probes flagged
 *                                   "leftover" if alpha > 0
 *   - summary.json                 one-line summary of what was written
 *
 * The probe always returns pass: true — its job is to produce
 * artefacts to review, not to gate CI. Once we know what "clean"
 * looks like, we can add assertions on the leftover-samples (alpha
 * must equal 0 at every probed coord, etc.).
 */

import { writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';

const TRACK_ID = 'custom_rampeval';

export async function run({ page, outDir }) {
    const subDir = path.join(outDir, 'ramp-eval');
    await mkdir(subDir, { recursive: true });

    // 1. Load fixture + enter play mode + grab static ramp metadata.
    const setup = await page.evaluate((trackId) => {
        const a = window.__SWAYTRACE_AGENT__;
        const g = a.game;
        // Set window.__SWAYTRACE_RAMP_DEBUG__ = true before running this
        // probe (e.g. from devtools, or inside the page.evaluate) to swap
        // the warp fill to magenta + walls to cyan — useful when chasing
        // "what is painting in the seam area" artifacts.
        g.loadTrack(trackId);
        a.enterPlayMode();
        a.suspendRemoteInterp(true);
        const diag = a.getRampDiagnostics();
        if (diag.length === 0) return { error: 'chunker emitted zero ramp transitions on the eval fixture' };
        // Pause now that initial layout settled.
        a.setPaused(true);
        // We also need the chunker's per-sample spacing estimate so we
        // know how far past the seam the chunker's ribbon overlap
        // legitimately reaches. Eyeball it from the polygon's tangent
        // length and the renderExtension we asked for.
        return {
            mapSize: g.mapSize,
            ramps: diag,
        };
    }, TRACK_ID);

    if (setup.error) return { pass: false, message: setup.error };

    const allLeftovers = [];
    const allShots = [];

    for (const ramp of setup.ramps) {
        const poly = ramp.polygon;
        // Tangent (from-side mid → to-side mid).
        const aX = (poly[0][0] + poly[3][0]) * 0.5;
        const aY = (poly[0][1] + poly[3][1]) * 0.5;
        const bX = (poly[1][0] + poly[2][0]) * 0.5;
        const bY = (poly[1][1] + poly[2][1]) * 0.5;
        let tx = bX - aX;
        let ty = bY - aY;
        const tLen = Math.hypot(tx, ty);
        if (tLen > 0) { tx /= tLen; ty /= tLen; }
        const nx = -ty;
        const ny = tx;
        const seamCx = (aX + bX) * 0.5;
        const seamCy = (aY + bY) * 0.5;
        // Half-extents derived from the polygon itself.
        const polyTangentHalf = tLen * 0.5;
        const polyNormalHalf = Math.hypot(
            (poly[0][0] + poly[3][0]) * 0.5 - aX, // = 0 by construction
            (poly[0][1] - poly[3][1]) * 0.5,      // = halfWidth in normal direction
        ) || Math.hypot(poly[0][0] - poly[3][0], poly[0][1] - poly[3][1]) * 0.5;

        // Camera angles: each is { name, camX, camY, carPx, carPy, carLayer }.
        // approach-low: camera 1.2 polygon-lengths back on the from side,
        //               car sitting on the LOW road comfortably before the seam.
        const backStep = polyTangentHalf * 2 + 80;
        const fwdStep = polyTangentHalf * 2 + 80;
        const lowSideX = seamCx - tx * backStep;
        const lowSideY = seamCy - ty * backStep;
        const highSideX = seamCx + tx * fwdStep;
        const highSideY = seamCy + ty * fwdStep;
        const angles = [
            { name: 'approach-low',  camX: lowSideX,  camY: lowSideY,  carPx: lowSideX,  carPy: lowSideY,  carLayer: ramp.fromLayer },
            { name: 'enter',         camX: seamCx,    camY: seamCy,    carPx: aX,        carPy: aY,        carLayer: ramp.fromLayer },
            { name: 'mid',           camX: seamCx,    camY: seamCy,    carPx: seamCx,    carPy: seamCy,    carLayer: ramp.fromLayer },
            { name: 'exit',          camX: seamCx,    camY: seamCy,    carPx: bX,        carPy: bY,        carLayer: ramp.toLayer },
            { name: 'approach-high', camX: highSideX, camY: highSideY, carPx: highSideX, carPy: highSideY, carLayer: ramp.toLayer },
        ];

        const safeId = ramp.id.replace(/[^a-z0-9_-]/gi, '_');

        for (const angle of angles) {
            // Place the car, frame the camera, force layer logic + render.
            const observed = await page.evaluate((args) => {
                const a = window.__SWAYTRACE_AGENT__;
                a.setLocalCarPose(args.carPx, args.carPy, args.carLayer, 0, 0, 0);
                a.setCameraTarget(args.camX, args.camY);
                a.runLayerTickOnce();
                a.renderOnce();
                const d = a.getRampDiagnostics().find(r => r.id === args.rampId);

                // Probe the chunker overlap band on both per-layer
                // canvases. Sample 5 steps along the tangent, just
                // past the gameplay polygon's edge on the OTHER side
                // (where the chunker's overlap legitimately lives).
                // Any alpha > 0 here = a leftover the carve missed.
                const samples = [];
                const polyTangentHalf = args.polyTangentHalf;
                const ext = d?.renderExtension ?? 0;
                // Probe range: from polygon edge → polygon edge + ext.
                for (const side of ['fromOverlap', 'toOverlap']) {
                    for (let i = 1; i <= 6; i++) {
                        const ti = i / 6; // 1/6, 2/6, ..., 1
                        // Tangent step PAST the polygon edge on this side.
                        const dist = polyTangentHalf + ti * ext;
                        const sign = side === 'fromOverlap' ? -1 : +1;
                        const wx = args.seamCx + args.tx * sign * dist;
                        const wy = args.seamCy + args.ty * sign * dist;
                        // The "wrong canvas" for this side: forward
                        // overlap of LOW chunk lives on LOW canvas
                        // (carve should have removed it); backward
                        // overlap of HIGH chunk lives on HIGH canvas.
                        const probeLayer = side === 'fromOverlap'
                            ? args.toLayerNum   // backward of seam ⇒ HIGH chunk's overlap → HIGH canvas
                            : args.fromLayerNum; // forward of seam ⇒ LOW chunk's overlap → LOW canvas
                        // Wait — the sign convention: tangent direction
                        // goes from fromLayer-side → toLayer-side, so
                        // sign=+1 is INTO the toLayer area. The chunk
                        // whose overlap reaches there is the fromLayer
                        // chunk (which extends 2 samples forward). So
                        // fromLayer's canvas is the one to probe.
                        const fixed = side === 'toOverlap' ? args.fromLayerNum : args.toLayerNum;
                        const px = a.samplePixelLayer(fixed, wx, wy);
                        samples.push({
                            side,
                            t: ti,
                            world: { x: wx, y: wy },
                            probeLayer: fixed,
                            pixel: px,
                            isLeftover: !!(px && px.a > 0),
                        });
                    }
                }
                return {
                    warpScreen: d?.warpScreen ?? null,
                    samples,
                };
            }, {
                carPx: angle.carPx, carPy: angle.carPy, carLayer: angle.carLayer,
                camX: angle.camX, camY: angle.camY,
                rampId: ramp.id,
                seamCx, seamCy, tx, ty,
                polyTangentHalf,
                fromLayerNum: ramp.fromLayer, toLayerNum: ramp.toLayer,
            });

            const pngPath = path.join(subDir, `${safeId}-${angle.name}.png`);
            await page.screenshot({ path: pngPath, type: 'png' });

            const leftoverCount = observed.samples.filter(s => s.isLeftover).length;
            allShots.push({
                rampId: ramp.id,
                angle: angle.name,
                car: { x: angle.carPx, y: angle.carPy, layer: angle.carLayer },
                camera: { x: angle.camX, y: angle.camY },
                warpScreen: observed.warpScreen,
                leftoverCount,
                screenshot: path.relative(outDir, pngPath),
            });
            for (const s of observed.samples) {
                if (s.isLeftover) {
                    allLeftovers.push({ rampId: ramp.id, angle: angle.name, ...s });
                }
            }
        }

        await writeFile(
            path.join(subDir, `${safeId}-diag.json`),
            JSON.stringify(ramp, null, 2),
        );
    }

    await writeFile(
        path.join(subDir, 'summary.json'),
        JSON.stringify({
            at: new Date().toISOString(),
            ramps: setup.ramps.length,
            shots: allShots,
        }, null, 2),
    );
    await writeFile(
        path.join(subDir, 'leftover-samples.json'),
        JSON.stringify({
            at: new Date().toISOString(),
            total: allLeftovers.length,
            samples: allLeftovers,
        }, null, 2),
    );

    return {
        pass: true,
        message: `wrote ${allShots.length} shots across ${setup.ramps.length} ramp(s); ${allLeftovers.length} leftover pixel samples (>0 alpha past polygon edge in chunker overlap band)`,
    };
}
