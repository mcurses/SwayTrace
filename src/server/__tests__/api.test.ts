/**
 * P094 — replaces the playwright probes 17 + 18 with a jest+supertest
 * integration test. Spawns server.ts on a random port pointed at a
 * tmp data dir (so we don't touch ~/.swaytrace), exercises every
 * write endpoint with both happy + reject payloads.
 *
 * Faster than the harness flow (no headless Chrome, no webpack), and
 * runs as part of `npm test`.
 */

import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { ChildProcess, spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const PORT = 3098;
const BASE = `http://127.0.0.1:${PORT}`;

let server: ChildProcess;
let dataDir: string;

async function waitFor(predicate: () => Promise<boolean>, timeoutMs: number, intervalMs = 100): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        try { if (await predicate()) return; } catch { /* ignore until timeout */ }
        await new Promise((r) => setTimeout(r, intervalMs));
    }
    throw new Error(`waitFor timed out after ${timeoutMs}ms`);
}

beforeAll(async () => {
    dataDir = await mkdtemp(join(tmpdir(), 'swaytrace-test-'));
    server = spawn('npx', ['ts-node', '--transpile-only', 'server.ts'], {
        cwd: process.cwd(),
        env: {
            ...process.env,
            PORT: String(PORT),
            SWAYTRACE_DATA_DIR: dataDir,
            NODE_ENV: 'test',
        },
        stdio: 'pipe',
    });
    await waitFor(async () => {
        const res = await fetch(`${BASE}/healthz`);
        return res.ok;
    }, 30000);
}, 60000);

afterAll(async () => {
    if (server && !server.killed) {
        server.kill('SIGTERM');
        await new Promise((r) => setTimeout(r, 200));
        if (!server.killed) server.kill('SIGKILL');
    }
    if (dataDir) await rm(dataDir, { recursive: true, force: true });
});

const json = (body: any) => ({
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
});

function rid(): string {
    return Math.random().toString(36).slice(2, 14).padEnd(12, 'x');
}

// ---- P090 hardening assertions (formerly probe 17-server-hardening) ----

describe('P090 input caps', () => {
    it('rejects oversize bundle.centerPath (>2000) with 400 + reason', async () => {
        const overCap = {
            version: 1, name: 'over', mapSize: { width: 100, height: 100 },
            centerPath: Array.from({ length: 2001 }, (_, i) => ({ id: `n${i}`, x: i, y: 0 })),
            defaultWidth: 80, widthProfile: [1],
            resampleN: 10, derived: {},
        };
        const res = await fetch(`${BASE}/tracks`, json(overCap));
        expect(res.status).toBe(400);
        const body = await res.json() as any;
        expect(typeof body.reason).toBe('string');
        expect(body.reason).toMatch(/centerPath/);
    });

    it('accepts a valid small bundle (200)', async () => {
        const res = await fetch(`${BASE}/tracks`, json({
            version: 1, name: 'small', mapSize: { width: 100, height: 100 },
            centerPath: [{ id: 'n0', x: 0, y: 0 }, { id: 'n1', x: 10, y: 10 }],
            defaultWidth: 80, widthProfile: [1, 1],
            resampleN: 10, derived: {},
        }));
        expect(res.status).toBe(200);
        const body = await res.json() as any;
        expect(typeof body.id).toBe('string');
    });

    it('rejects non-finite pose (Infinity via 1e400) with 400', async () => {
        const sid = rid();
        const res = await fetch(`${BASE}/session/${sid}`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: '{"lastPose": {"x": 1e400, "y": 0, "angle": 0, "layer": 0}}',
        });
        expect(res.status).toBe(400);
    });

    it('rejects pose far outside map bounds (400)', async () => {
        const sid = rid();
        const res = await fetch(`${BASE}/session/${sid}`, json({
            lastPose: { x: 9e9, y: 0, angle: 0, layer: 0 },
        }));
        expect(res.status).toBe(400);
    });

    it('accepts a sane pose', async () => {
        const sid = rid();
        const res = await fetch(`${BASE}/session/${sid}`, json({
            lastPose: { x: 100, y: 200, angle: 1.5, layer: 0 },
        }));
        expect(res.status).toBe(200);
    });

    it.each([
        ['below 1s', 500],
        ['above 1h', 10 * 3600 * 1000],
    ])('rejects bestMs %s (400)', async (_label, bestMs) => {
        const sid = rid();
        await fetch(`${BASE}/session/${sid}`, json({ trackId: 't1' }));
        const res = await fetch(`${BASE}/session/${sid}/best-lap`, json({
            trackId: 't1', bestMs, pathDownsampled: [], ghostFrames: [],
        }));
        expect(res.status).toBe(400);
    });

    it('rejects oversize ghostFrames (>10000) with 413', async () => {
        const sid = rid();
        await fetch(`${BASE}/session/${sid}`, json({ trackId: 't1' }));
        const fatGhost = Array.from({ length: 10_001 }, () => ({ t: 0, x: 0, y: 0 }));
        const res = await fetch(`${BASE}/session/${sid}/best-lap`, json({
            trackId: 't1', bestMs: 30000, pathDownsampled: [], ghostFrames: fatGhost,
        }));
        expect(res.status).toBe(413);
    });

    it('accepts a valid best lap', async () => {
        const sid = rid();
        await fetch(`${BASE}/session/${sid}`, json({ trackId: 't1' }));
        const res = await fetch(`${BASE}/session/${sid}/best-lap`, json({
            trackId: 't1', bestMs: 29000, pathDownsampled: [[0, 0], [1, 1]], ghostFrames: [],
        }));
        expect(res.status).toBe(200);
    });

    it('rejects oversize debug-log events (>5000) with 413', async () => {
        const fatEvents = Array.from({ length: 5001 }, (_, i) => ({ kind: 'noop', i }));
        const res = await fetch(`${BASE}/debug-log`, json({ events: fatEvents }));
        expect(res.status).toBe(413);
    });

    it('accepts a small debug-log batch', async () => {
        const res = await fetch(`${BASE}/debug-log`, json({
            events: [{ kind: 'api-test', n: 1 }],
        }));
        expect(res.status).toBe(200);
    });
});

// ---- E30 track manager flow (formerly probe 18-track-manager) ----

describe('E30 track sharing', () => {
    it('publishes a bundle with authorSessionId and surfaces authorName in /tracks', async () => {
        const author = rid();
        await fetch(`${BASE}/session/${author}`, json({ name: 'TestAlice' }));
        const trackName = `t-${rid()}`;
        const pubRes = await fetch(`${BASE}/tracks`, json({
            version: 1, name: trackName,
            mapSize: { width: 1000, height: 1000 },
            centerPath: [{ id: 'n0', x: 100, y: 100 }, { id: 'n1', x: 200, y: 200 }],
            defaultWidth: 80, widthProfile: [1, 1],
            resampleN: 30, derived: {},
            authorSessionId: author,
        }));
        expect(pubRes.status).toBe(200);
        const { id } = await pubRes.json() as any;
        expect(typeof id).toBe('string');

        const listRes = await fetch(`${BASE}/tracks`);
        const list = await listRes.json() as any[];
        const found = list.find((t: any) => t.id === id);
        expect(found).toBeTruthy();
        expect(found.name).toBe(trackName);
        expect(found.authorSessionId).toBe(author);
        expect(found.authorName).toBe('TestAlice');

        const detailRes = await fetch(`${BASE}/tracks/${id}`);
        const detail = await detailRes.json() as any;
        expect(detail.name).toBe(trackName);
        expect(detail.authorSessionId).toBe(author);
        expect(detail.centerPath).toHaveLength(2);
    });
});

// ---- E31 rooms over HTTP (broadcast filter is integration-tested separately) ----

describe('E31 rooms REST', () => {
    it('full lifecycle: create, join, setTrack (host-only), leave-as-host destroys', async () => {
        const host = rid();
        const joiner = rid();
        await fetch(`${BASE}/session/${host}`, json({ name: 'Host' }));

        const createRes = await fetch(`${BASE}/rooms`, json({
            name: 'Test Room', hostSessionId: host, currentTrackId: 't_initial', isPublic: true,
        }));
        expect(createRes.status).toBe(200);
        const { id: roomId } = await createRes.json() as any;
        expect(roomId).toBeTruthy();

        const joinRes = await fetch(`${BASE}/rooms/${roomId}/join`, json({ sessionId: joiner }));
        expect(joinRes.status).toBe(200);

        const detail = await (await fetch(`${BASE}/rooms/${roomId}`)).json() as any;
        expect(detail.participantCount).toBe(2);
        expect(detail.hostName).toBe('Host');

        // Non-host setTrack rejected.
        const forbiddenRes = await fetch(`${BASE}/rooms/${roomId}/track`, json({
            sessionId: joiner, trackId: 't_jonky',
        }));
        expect(forbiddenRes.status).toBe(403);

        // Host setTrack accepted.
        const okRes = await fetch(`${BASE}/rooms/${roomId}/track`, json({
            sessionId: host, trackId: 't_new',
        }));
        expect(okRes.status).toBe(200);
        const after = await (await fetch(`${BASE}/rooms/${roomId}`)).json() as any;
        expect(after.currentTrackId).toBe('t_new');

        // E54.4 — host leaves with a member present → migration, not death.
        const leaveRes = await fetch(`${BASE}/rooms/${roomId}/leave`, json({ sessionId: host }));
        expect(leaveRes.status).toBe(200);
        const migrated = await (await fetch(`${BASE}/rooms/${roomId}`)).json() as any;
        expect(migrated.hostSessionId).toBe(joiner);
        expect(migrated.participantCount).toBe(1);

        // Last member leaves → room destroyed.
        await fetch(`${BASE}/rooms/${roomId}/leave`, json({ sessionId: joiner }));
        const gone = await fetch(`${BASE}/rooms/${roomId}`);
        expect(gone.status).toBe(404);
    });

    it('listPublic returns only public rooms', async () => {
        const host = rid();
        const cr = await fetch(`${BASE}/rooms`, json({ name: 'pub', hostSessionId: host, isPublic: true }));
        const { id } = await cr.json() as any;
        const list = await (await fetch(`${BASE}/rooms`)).json() as any;
        expect(list.rooms.some((r: any) => r.id === id)).toBe(true);
        await fetch(`${BASE}/rooms/${id}/leave`, json({ sessionId: host }));
    });
});

describe('E54.1 room settings REST', () => {
    it('host updates settings; join respects maxPlayers; race uses the room duration', async () => {
        const host = rid();
        const cr = await fetch(`${BASE}/rooms`, json({ name: 'Cfg Room', hostSessionId: host, currentTrackId: 't1' }));
        const { id } = await cr.json() as any;

        // Defaults present in the summary.
        const before = await (await fetch(`${BASE}/rooms/${id}`)).json() as any;
        expect(before.settings).toMatchObject({ raceDurationMs: 180_000, carPolicy: 'any', maxPlayers: 8 });

        // Non-host forbidden.
        const forb = await fetch(`${BASE}/rooms/${id}/settings`, json({ sessionId: rid(), maxPlayers: 4 }));
        expect(forb.status).toBe(403);

        // Invalid rejected with a reason.
        const bad = await fetch(`${BASE}/rooms/${id}/settings`, json({ sessionId: host, raceDurationMs: 5 }));
        expect(bad.status).toBe(400);
        expect(((await bad.json()) as any).reason).toBeTruthy();

        // Valid patch lands.
        const ok = await fetch(`${BASE}/rooms/${id}/settings`, json({
            sessionId: host, maxPlayers: 2, raceDurationMs: 60_000, carPolicy: 'fixed:hoonivan', name: 'Renamed',
        }));
        expect(ok.status).toBe(200);
        const after = await (await fetch(`${BASE}/rooms/${id}`)).json() as any;
        expect(after.name).toBe('Renamed');
        expect(after.settings).toMatchObject({ maxPlayers: 2, raceDurationMs: 60_000, carPolicy: 'fixed:hoonivan' });

        // maxPlayers=2: second member fits, third rejected.
        expect((await fetch(`${BASE}/rooms/${id}/join`, json({ sessionId: rid() }))).status).toBe(200);
        expect((await fetch(`${BASE}/rooms/${id}/join`, json({ sessionId: rid() }))).status).toBe(503);

        // Race start without explicit duration uses the room setting.
        const start = await fetch(`${BASE}/rooms/${id}/race/start`, json({ sessionId: host }));
        expect(start.status).toBe(200);
        const race = await (await fetch(`${BASE}/rooms/${id}/race`)).json() as any;
        expect(race.race.durationMs).toBe(60_000);

        await fetch(`${BASE}/rooms/${id}/race/abort`, json({ sessionId: host }));
        await fetch(`${BASE}/rooms/${id}/leave`, json({ sessionId: host }));
    });
});
