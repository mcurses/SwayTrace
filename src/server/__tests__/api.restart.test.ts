/**
 * E54.2 — REAL restart drill: spawn server.ts, create + configure a
 * room, SIGTERM the process, respawn on the same data dir, and assert
 * the room (with settings + members) is still there. Complements the
 * store-level round-trip in roomPersistence.test.ts.
 *
 * (The Playwright probe harness deliberately can't restart the shared
 * game server — see the E52.1 STORIES note — so the drill lives here.)
 */

import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { ChildProcess, spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makeKeyedFetch } from '../testing/keyedFetch';

const PORT = 3097;
const BASE = `http://127.0.0.1:${PORT}`;
// E60.2 — session-naming calls carry the session key, like the real client.
const fetch = makeKeyedFetch(BASE);

let dataDir: string;
let server: ChildProcess | null = null;

function json(body: unknown) {
    return {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
    } as const;
}

async function waitFor(predicate: () => Promise<boolean>, timeoutMs: number, intervalMs = 100): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        try { if (await predicate()) return; } catch { /* retry */ }
        await new Promise((r) => setTimeout(r, intervalMs));
    }
    throw new Error(`waitFor timed out after ${timeoutMs}ms`);
}

function spawnServer(): ChildProcess {
    return spawn('npx', ['ts-node', '--transpile-only', 'server.ts'], {
        cwd: process.cwd(),
        env: {
            ...process.env, PORT: String(PORT), SWAYTRACE_DATA_DIR: dataDir, NODE_ENV: 'test',
            // E60.4 — short enough to watch a restored room expire, long
            // enough for the socket-less setup before the restart.
            SWAYTRACE_PRESENCE_GRACE_MS: '4000', SWAYTRACE_PRESENCE_SWEEP_MS: '200',
        },
        stdio: 'pipe',
    });
}

async function stopServer(proc: ChildProcess): Promise<void> {
    await new Promise<void>((resolve) => {
        proc.once('exit', () => resolve());
        proc.kill('SIGTERM');
        setTimeout(() => { proc.kill('SIGKILL'); }, 5000).unref();
    });
}

beforeAll(async () => {
    dataDir = await mkdtemp(join(tmpdir(), 'swaytrace-restart-'));
}, 60000);

afterAll(async () => {
    if (server) await stopServer(server);
    await rm(dataDir, { recursive: true, force: true });
});

describe('E54.2 rooms survive a server restart', () => {
    it('room + settings + members are restored after SIGTERM + respawn', async () => {
        server = spawnServer();
        await waitFor(async () => (await fetch(`${BASE}/healthz`)).ok, 30000);

        const host = 'hostrestart12345';
        const joiner = 'joinrestart12345';
        const cr = await fetch(`${BASE}/rooms`, json({ name: 'Survivor', hostSessionId: host, currentTrackId: 't1' }));
        const { id } = await cr.json() as any;
        expect(id).toBeTruthy();
        await fetch(`${BASE}/rooms/${id}/join`, json({ sessionId: joiner }));
        await fetch(`${BASE}/rooms/${id}/settings`, json({ sessionId: host, maxPlayers: 4, raceDurationMs: 120_000 }));

        await stopServer(server);
        server = spawnServer();
        await waitFor(async () => (await fetch(`${BASE}/healthz`)).ok, 30000);

        const res = await fetch(`${BASE}/rooms/${id}`);
        expect(res.status).toBe(200);
        const room = await res.json() as any;
        expect(room.name).toBe('Survivor');
        expect(room.participantCount).toBe(2);
        expect(room.settings).toMatchObject({ maxPlayers: 4, raceDurationMs: 120_000 });
        expect(room.currentTrackId).toBe('t1');

        // E60.4 — nobody came back for it: the restored room expires like any other.
        await waitFor(async () => (await fetch(`${BASE}/rooms/${id}`)).status === 404, 15000);
    }, 120000);
});
