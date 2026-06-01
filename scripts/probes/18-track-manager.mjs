/**
 * E30.5 — end-to-end track-publish + browse probe.
 *
 * Walks the full happy path:
 *   1. Publish a tiny valid bundle from Player 1 (via the
 *      AgentFacade.loadCustomBundle path so we have a real local track,
 *      then publishSharedTrack via the existing client wrapper).
 *   2. Player 2 in a fresh context lists /tracks via SessionClient-style
 *      raw fetch — asserts the new bundle shows up with the publisher's
 *      sessionId stamped.
 *   3. Player 2 fetches the bundle by id and confirms the round-trip
 *      preserved name + centerPath length.
 *   4. Negative case: P090 over-cap centerPath (2001 nodes) is rejected
 *      with a non-empty reason string.
 *
 * Uses a per-run unique track name so the assertions are deterministic
 * even when prior runs left tracks on disk.
 */

import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

const BASE = 'http://localhost:3000';

function randId() {
    return Math.random().toString(36).slice(2, 10);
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

async function get(url) {
    const res = await fetch(url);
    let json = null;
    try { json = await res.json(); } catch {}
    return { status: res.status, json };
}

export async function run({ outDir }) {
    const subdir = path.join(outDir, 'track-manager');
    await mkdir(subdir, { recursive: true });

    const trackName = `probe-${Date.now()}-${randId()}`;
    const authorSessionId = `auth${randId().padEnd(12, 'x')}`.slice(0, 16);

    // Seed the author's session row so the list endpoint can join a name.
    await post(`${BASE}/session/${authorSessionId}`, { name: 'ProbeAlice' });

    // T1 — publish a valid bundle
    const validBundle = {
        version: 1,
        name: trackName,
        mapSize: { width: 1000, height: 1000 },
        centerPath: [
            { id: 'n0', x: 100, y: 100 },
            { id: 'n1', x: 200, y: 200 },
            { id: 'n2', x: 300, y: 100 },
        ],
        defaultWidth: 80,
        widthProfile: [1, 1, 1],
        resampleN: 30,
        derived: {},
        authorSessionId,
    };
    const t1 = await post(`${BASE}/tracks`, validBundle);
    const trackId = t1.json?.id ?? null;
    const t1Pass = t1.status === 200 && typeof trackId === 'string' && trackId.length > 0;

    // T2 — list /tracks; assert the new entry is there with author info
    const list = await get(`${BASE}/tracks`);
    const found = Array.isArray(list.json) ? list.json.find((r) => r.id === trackId) : null;
    const t2Pass = !!found
        && found.name === trackName
        && found.authorSessionId === authorSessionId
        && found.authorName === 'ProbeAlice';

    // T3 — fetch the bundle by id; assert round-trip
    const detail = await get(`${BASE}/tracks/${trackId}`);
    const t3Pass = detail.status === 200
        && detail.json?.name === trackName
        && Array.isArray(detail.json?.centerPath)
        && detail.json.centerPath.length === 3
        && detail.json?.authorSessionId === authorSessionId;

    // T4 — over-cap centerPath rejected with reason
    const overCap = {
        ...validBundle,
        name: `${trackName}-overcap`,
        centerPath: Array.from({ length: 2001 }, (_, i) => ({ id: `n${i}`, x: i, y: 0 })),
    };
    const t4 = await post(`${BASE}/tracks`, overCap);
    const t4Pass = t4.status === 400 && typeof t4.json?.reason === 'string' && t4.json.reason.length > 0;

    const asserts = [
        { id: 'T1-publish-valid', pass: t1Pass, detail: { status: t1.status, id: trackId } },
        { id: 'T2-list-has-entry-with-author', pass: t2Pass, detail: { found } },
        { id: 'T3-detail-roundtrip', pass: t3Pass, detail: { name: detail.json?.name } },
        { id: 'T4-overcap-rejected-with-reason', pass: t4Pass, detail: { status: t4.status, reason: t4.json?.reason } },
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
