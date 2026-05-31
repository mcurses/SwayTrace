/**
 * E28.7 — reload-survives-reload probe.
 *
 * Drives the full bootstrap → save → reload → restore loop end-to-end:
 *  1. load a fixture track + capture trackId
 *  2. teleport the car to a known pose
 *  3. POST a synthetic best lap + force a pose save
 *  4. screenshot pre-reload
 *  5. page.reload()
 *  6. wait for the agent facade to be re-installed
 *  7. assert (sessionId, trackId, car pose, best-lap ms) all match pre-reload
 *  8. screenshot post-reload
 *
 * sessionStorage is preserved across page.reload() so the session id
 * stays stable. The server's sqlite store keeps the snapshot. Together
 * the page should look identical to before the reload (modulo
 * time-of-day, which is wall-clock driven and out of scope per
 * STORIES.md).
 */

import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

const TRACK_FIXTURE_ID = 'custom_rampeval';
const KNOWN_POSE = { x: 1234.5, y: 678.9, layer: 1, angle: 0.5 };
const SYNTHETIC_LAP_MS = 30000;

export async function run({ page, outDir }) {
    const subdir = path.join(outDir, 'session-reload');
    await mkdir(subdir, { recursive: true });

    // Step 1-3: load track, capture state, push synthetic best lap +
    // pose save. All inside the same page.evaluate so the agent
    // reference stays valid even if the runtime hot-reloads anything.
    const before = await page.evaluate(async (args) => {
        const a = window.__SWAYTRACE_AGENT__;
        const g = a.game;
        g.loadTrack(args.trackId);
        a.enterPlayMode();
        for (let i = 0; i < 30; i++) a.renderOnce();
        // Wait a few real ticks so the GameLoop's simStep consumes the
        // start-line pendingSpawn that loadTrack queued. Then clear any
        // remainder and set the probe's target pose explicitly so the
        // very next simStep doesn't snap the car back to the start.
        await new Promise((r) => setTimeout(r, 100));
        a.clearPendingSpawn();
        a.setLocalCarPose(args.pose.x, args.pose.y, args.pose.layer, args.pose.angle, 0, 0);
        for (let i = 0; i < 5; i++) a.renderOnce();

        const trackId = a.getCurrentTrackId();
        await a.pushSyntheticBestLap(trackId, args.bestMs, [[1, 1], [2, 2], [3, 3]]);
        await a.savePoseNow();

        return {
            sessionId: a.getSessionId(),
            trackId,
            pose: a.getLocalCarPose(),
            bestMs: a.getBestForTrack(trackId),
            // P089 — capture time-of-day so we can prove the post-reload
            // value is continuous (server-anchored) instead of resetting.
            timeOfDay: a.getTimeOfDay().t,
        };
    }, { trackId: TRACK_FIXTURE_ID, pose: KNOWN_POSE, bestMs: SYNTHETIC_LAP_MS });

    await page.screenshot({ path: path.join(subdir, 'before.png') });

    // Step 4: reload. sessionStorage + localStorage persist; server
    // snapshot survives.
    await page.reload({ waitUntil: 'load' });
    await page.waitForFunction(
        () => !!(window.__SWAYTRACE_AGENT__?.game?.playerManager?.getLocalPlayer?.()),
        null,
        { timeout: 30000 },
    );
    // A few frames so spawn applies + best-lap HUD picks up the cache.
    await page.evaluate(() => {
        const a = window.__SWAYTRACE_AGENT__;
        a.enterPlayMode();
        for (let i = 0; i < 30; i++) a.renderOnce();
    });

    const after = await page.evaluate(() => {
        const a = window.__SWAYTRACE_AGENT__;
        const trackId = a.getCurrentTrackId();
        return {
            sessionId: a.getSessionId(),
            trackId,
            pose: a.getLocalCarPose(),
            bestMs: a.getBestForTrack(trackId),
            timeOfDay: a.getTimeOfDay().t,
        };
    });

    await page.screenshot({ path: path.join(subdir, 'after.png') });

    // Step 5: assertions.
    const asserts = [
        {
            id: 'A1-sessionId',
            description: 'sessionStorage id preserved across reload',
            pass: before.sessionId === after.sessionId && !!after.sessionId,
            detail: { before: before.sessionId, after: after.sessionId },
        },
        {
            id: 'A2-trackId',
            description: 'loaded trackId restored from snapshot',
            pass: before.trackId === after.trackId && !!after.trackId,
            detail: { before: before.trackId, after: after.trackId },
        },
        {
            id: 'A3-pose-x',
            description: 'car x within 1 px of saved pose',
            pass: !!(after.pose && Math.abs(after.pose.x - KNOWN_POSE.x) < 1),
            detail: { saved: KNOWN_POSE.x, after: after.pose?.x ?? null },
        },
        {
            id: 'A4-pose-y',
            description: 'car y within 1 px of saved pose',
            pass: !!(after.pose && Math.abs(after.pose.y - KNOWN_POSE.y) < 1),
            detail: { saved: KNOWN_POSE.y, after: after.pose?.y ?? null },
        },
        {
            id: 'A5-pose-layer',
            description: 'car layer restored',
            pass: !!(after.pose && after.pose.layer === KNOWN_POSE.layer),
            detail: { saved: KNOWN_POSE.layer, after: after.pose?.layer ?? null },
        },
        {
            id: 'A6-best-lap-ms',
            description: 'best lap ms preserved (cache seeded from snapshot)',
            pass: after.bestMs === SYNTHETIC_LAP_MS,
            detail: { saved: SYNTHETIC_LAP_MS, after: after.bestMs },
        },
        {
            // P089 — server-anchored time-of-day. Reload advances t by
            // at most a few seconds wall-time (< 0.05 of a 300s cycle),
            // so the delta should be < 0.05. Without server anchoring
            // the value resets to whatever the local default is.
            id: 'A7-time-of-day-continuous',
            description: 'timeOfDay is server-anchored (continuous across reload)',
            pass: typeof before.timeOfDay === 'number'
                && typeof after.timeOfDay === 'number'
                && Math.abs(after.timeOfDay - before.timeOfDay) < 0.05,
            detail: { before: before.timeOfDay, after: after.timeOfDay },
        },
    ];

    const failed = asserts.filter(a => !a.pass);
    const ok = failed.length === 0;

    await writeFile(path.join(subdir, 'checklist.json'), JSON.stringify(asserts, null, 2));
    await writeFile(path.join(subdir, 'diag.json'), JSON.stringify({ before, after }, null, 2));

    return {
        pass: ok,
        message: ok
            ? `${asserts.length}/${asserts.length} assertions passed`
            : `failed: ${failed.map(f => f.id).join(', ')}`,
    };
}
