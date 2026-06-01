/**
 * P090 — server hardening probe.
 *
 * Hits every write endpoint with an OVER-CAP payload and asserts the
 * server replies 4xx instead of writing it to disk / DB. Also fires a
 * valid baseline request at each endpoint to confirm the happy path
 * still returns 2xx.
 *
 * Endpoints tested:
 *   POST /tracks                  — oversize bundle.centerPath
 *   POST /session/:id             — Infinity in lastPose
 *   POST /session/:id/best-lap    — oversize ghostFrames, bestMs OOB
 *   POST /debug-log               — oversize events array
 *
 * Each test uses a unique session id so we don't leak rows from
 * previous probe runs.
 */

import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

const BASE = 'http://localhost:3000';

function randId() {
    let s = '';
    const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
    for (let i = 0; i < 16; i++) s += chars[Math.floor(Math.random() * chars.length)];
    return s;
}

async function post(url, body) {
    const res = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
    });
    let json = null;
    try { json = await res.json(); } catch {}
    return { status: res.status, json };
}

export async function run({ outDir }) {
    const subdir = path.join(outDir, 'server-hardening');
    await mkdir(subdir, { recursive: true });

    const sid = randId();
    const tid = `t_${randId().slice(0, 8)}`;

    // --- Baseline session + best-lap so happy paths work ---
    await post(`${BASE}/session/${sid}`, { trackId: tid });

    // --- T1: oversize centerPath ---
    const fatCenter = Array.from({ length: 2001 }, (_, i) => ({ id: `n${i}`, x: i, y: 0 }));
    const t1 = await post(`${BASE}/tracks`, {
        version: 1, name: 'over', mapSize: { width: 100, height: 100 },
        centerPath: fatCenter, defaultWidth: 80, widthProfile: [1],
        resampleN: 10, derived: {},
    });
    const t1Pass = t1.status === 400;

    // --- T1b: valid small bundle still works ---
    const t1b = await post(`${BASE}/tracks`, {
        version: 1, name: 'small', mapSize: { width: 100, height: 100 },
        centerPath: [{ id: 'n0', x: 0, y: 0 }, { id: 'n1', x: 10, y: 10 }],
        defaultWidth: 80, widthProfile: [1, 1],
        resampleN: 10, derived: {},
    });
    const t1bPass = t1b.status === 200 && typeof t1b.json?.id === 'string';

    // --- T2: NaN/Infinity pose rejected.
    // JSON.stringify normalises Infinity → null on the client, so we
    // send the body manually with `1e400` which Node's JSON.parse turns
    // back into Infinity at the server. This is the realistic attack
    // shape: a raw curl POST with a too-large literal.
    const t2Raw = await fetch(`${BASE}/session/${sid}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{"lastPose": {"x": 1e400, "y": 0, "angle": 0, "layer": 0}}',
    });
    const t2Pass = t2Raw.status === 400;
    const t2 = { status: t2Raw.status };

    // --- T2b: pose out of bounds rejected ---
    const t2b = await post(`${BASE}/session/${sid}`, {
        lastPose: { x: 9e9, y: 0, angle: 0, layer: 0 },
    });
    const t2bPass = t2b.status === 400;

    // --- T2c: valid pose accepted ---
    const t2c = await post(`${BASE}/session/${sid}`, {
        lastPose: { x: 100, y: 200, angle: 1.5, layer: 0 },
    });
    const t2cPass = t2c.status === 200 && t2c.json?.ok === true;

    // --- T3a: bestMs too small ---
    const t3a = await post(`${BASE}/session/${sid}/best-lap`, {
        trackId: tid, bestMs: 500, pathDownsampled: [], ghostFrames: [],
    });
    const t3aPass = t3a.status === 400;

    // --- T3b: bestMs too large (10 h ghost claim) ---
    const t3b = await post(`${BASE}/session/${sid}/best-lap`, {
        trackId: tid, bestMs: 10 * 3600 * 1000, pathDownsampled: [], ghostFrames: [],
    });
    const t3bPass = t3b.status === 400;

    // --- T3c: oversize ghostFrames ---
    const fatGhost = Array.from({ length: 10_001 }, () => ({ t: 0, x: 0, y: 0 }));
    const t3c = await post(`${BASE}/session/${sid}/best-lap`, {
        trackId: tid, bestMs: 30000, pathDownsampled: [], ghostFrames: fatGhost,
    });
    const t3cPass = t3c.status === 413;

    // --- T3d: valid best-lap accepted ---
    const t3d = await post(`${BASE}/session/${sid}/best-lap`, {
        trackId: tid, bestMs: 29000, pathDownsampled: [[0, 0], [1, 1]], ghostFrames: [],
    });
    const t3dPass = t3d.status === 200 && t3d.json?.ok === true;

    // --- T4: oversize debug-log events ---
    const fatEvents = Array.from({ length: 5001 }, (_, i) => ({ kind: 'noop', i }));
    const t4 = await post(`${BASE}/debug-log`, { events: fatEvents });
    const t4Pass = t4.status === 413;

    // --- T4b: small debug-log batch still works ---
    const t4b = await post(`${BASE}/debug-log`, {
        events: [{ kind: 'probe-hardening', n: 1 }],
    });
    const t4bPass = t4b.status === 200 && t4b.json?.ok === true;

    const asserts = [
        { id: 'T1-centerpath-overflow-rejected', pass: t1Pass, detail: { status: t1.status, reason: t1.json?.reason } },
        { id: 'T1b-small-bundle-accepted',       pass: t1bPass, detail: { status: t1b.status } },
        { id: 'T2-infinity-pose-rejected',       pass: t2Pass, detail: { status: t2.status } },
        { id: 'T2b-pose-out-of-bounds-rejected', pass: t2bPass, detail: { status: t2b.status } },
        { id: 'T2c-valid-pose-accepted',         pass: t2cPass, detail: { status: t2c.status } },
        { id: 'T3a-bestMs-too-small-rejected',   pass: t3aPass, detail: { status: t3a.status } },
        { id: 'T3b-bestMs-too-large-rejected',   pass: t3bPass, detail: { status: t3b.status } },
        { id: 'T3c-ghostFrames-overflow-rejected', pass: t3cPass, detail: { status: t3c.status } },
        { id: 'T3d-valid-best-lap-accepted',     pass: t3dPass, detail: { status: t3d.status, accepted: t3d.json?.accepted } },
        { id: 'T4-debug-events-overflow-rejected', pass: t4Pass, detail: { status: t4.status } },
        { id: 'T4b-small-debug-batch-accepted',  pass: t4bPass, detail: { status: t4b.status } },
    ];

    await writeFile(path.join(subdir, 'checklist.json'), JSON.stringify(asserts, null, 2));

    const failed = asserts.filter(a => !a.pass);
    return {
        pass: failed.length === 0,
        message: failed.length === 0
            ? `${asserts.length}/${asserts.length} assertions passed`
            : `failed: ${failed.map(f => f.id).join(', ')}`,
    };
}
