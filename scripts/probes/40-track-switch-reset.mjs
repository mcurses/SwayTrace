/**
 * P138 — switching tracks leaves nothing of the previous track behind.
 *
 *  R1  on every built-in track and on a multi-layer custom track the car
 *      sits on the start line after the load, on the ground, standing still
 *  R2  the car faces the next checkpoint
 *  R3  skid trails drawn on one track are gone after switching to another
 *      track of the same map size (they used to survive)
 */

import { mkdir } from 'node:fs/promises';
import path from 'node:path';

const TRACKS = ['default', 'bounds2', 'bounds3', 'custom_rampeval'];

export async function run({ page, outDir }) {
    const subdir = path.join(outDir, 'track-switch-reset');
    await mkdir(subdir, { recursive: true });

    const original = await page.evaluate(() => window.__SWAYTRACE_AGENT__.getCurrentTrackId());
    const asserts = [];

    for (const trackId of TRACKS) {
        const r = await page.evaluate(async (id) => {
            const a = window.__SWAYTRACE_AGENT__;
            const g = a.game;
            a.enterPlayMode();
            // Leave the car somewhere silly, moving, in the air, on another layer.
            a.setLocalCarPose(123, 456, 3, 1, 9, 9);
            const car = g.playerManager.getLocalPlayer().car;
            car.z = 50; car.vz = 20;
            g.loadTrack(id);
            const cps = g.track.checkpoints;
            const mid = (c) => ({ x: (c.a.x + c.b.x) / 2, y: (c.a.y + c.b.y) / 2 });
            const start = mid(cps[0]);
            const next = cps.length > 1 ? mid(cps[1]) : null;
            const facing = next
                ? Math.cos(car.angle) * (next.x - start.x) + Math.sin(car.angle) * (next.y - start.y)
                : 1;
            const out = {
                dist: Math.hypot(car.position.x - start.x, car.position.y - start.y),
                speed: Math.hypot(car.velocity.x, car.velocity.y),
                z: car.z, vz: car.vz, layer: car.layer, renderLayer: car.renderLayer,
                facing,
            };
            await new Promise((res) => setTimeout(res, 400));
            return out;
        }, trackId);
        asserts.push({ id: `R1 ${trackId} on start line`, pass: r.dist < 1 && r.speed === 0 && r.z === 0 && r.vz === 0 && r.layer === r.renderLayer, detail: r });
        asserts.push({ id: `R2 ${trackId} faces next checkpoint`, pass: r.facing > 0, detail: r.facing });
        await page.screenshot({ path: path.join(subdir, `spawn-${trackId}.png`) });
    }

    const trails = await page.evaluate(async () => {
        const a = window.__SWAYTRACE_AGENT__;
        const g = a.game;
        g.loadTrack('bounds2');
        const p = g.playerManager.getLocalPlayer().car.position;
        a.pushTrailStamps([{ x: p.x, y: p.y }, { x: p.x + 20, y: p.y + 20 }]);
        for (let i = 0; i < 5; i++) a.renderOnce();
        const before = a.listTrailLayers().length;
        g.loadTrack('bounds3');
        const rightAfter = a.listTrailLayers().length;
        await new Promise((res) => setTimeout(res, 400));
        for (let i = 0; i < 5; i++) a.renderOnce();
        return { before, rightAfter, later: a.listTrailLayers().length };
    });
    asserts.push({ id: 'R3 trails drawn before the switch', pass: trails.before > 0, detail: trails });
    asserts.push({ id: 'R3 trails gone after the switch', pass: trails.rightAfter === 0 && trails.later === 0, detail: trails });

    await page.evaluate((id) => window.__SWAYTRACE_AGENT__.game.loadTrack(id), original);

    const failed = asserts.filter((x) => !x.pass);
    for (const f of failed) console.log(`    ✗ ${f.id}: ${JSON.stringify(f.detail)}`);
    return {
        pass: failed.length === 0,
        message: failed.length === 0
            ? `${asserts.length}/${asserts.length} assertions passed`
            : `failed: ${failed.map((f) => f.id).join('; ')}`,
    };
}
