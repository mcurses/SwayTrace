/**
 * E60 — "safe for strangers" drills against a real server process:
 * every rule that stops a visitor with curl gets a test here. Runs on
 * its own port (3094) with a tmp data dir.
 */

import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { ChildProcess, spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makeKeyedFetch } from '../testing/keyedFetch';

const PORT = 3094;
const BASE = `http://127.0.0.1:${PORT}`;

let server: ChildProcess;
let dataDir: string;

async function waitFor(predicate: () => Promise<boolean>, timeoutMs: number, intervalMs = 100): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        try { if (await predicate()) return; } catch { /* retry */ }
        await new Promise((r) => setTimeout(r, intervalMs));
    }
    throw new Error(`waitFor timed out after ${timeoutMs}ms`);
}

beforeAll(async () => {
    dataDir = await mkdtemp(join(tmpdir(), 'swaytrace-strangers-'));
    server = spawn('npx', ['ts-node', '--transpile-only', 'server.ts'], {
        cwd: process.cwd(),
        env: {
            ...process.env,
            PORT: String(PORT),
            SWAYTRACE_DATA_DIR: dataDir,
            NODE_ENV: 'test',
            DEV_FAKE_AUTH: '1',
            SWAYTRACE_AUTH_SECRET: 'test-secret',
            SWAYTRACE_DEBUG_LOG_MAX_BYTES: '4000',
            SWAYTRACE_ALLOWED_RETURN_ORIGINS: 'https://allowed.example',
        },
        stdio: 'pipe',
    });
    await waitFor(async () => (await fetch(`${BASE}/healthz`)).ok, 30000);
}, 60000);

afterAll(async () => {
    server?.kill('SIGTERM');
    await new Promise((r) => setTimeout(r, 300));
    if (server && !server.killed) server.kill('SIGKILL');
    await rm(dataDir, { recursive: true, force: true });
});

const keyed = makeKeyedFetch(BASE);

function sid(): string {
    return 'st' + Math.random().toString(36).slice(2, 14).padEnd(12, 'x');
}

const json = (body: any, headers: Record<string, string> = {}) => ({
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
});

describe('E60.1 free fixes', () => {
    it('the debug log stops growing at its byte cap (507)', async () => {
        const event = { kind: 'x', pad: 'p'.repeat(1500) };
        const first = await fetch(`${BASE}/debug-log`, json({ events: [event] }));
        expect(first.status).toBe(200);
        const second = await fetch(`${BASE}/debug-log`, json({ events: [event] }));
        expect(second.status).toBe(200);
        const third = await fetch(`${BASE}/debug-log`, json({ events: [event] }));
        expect(third.status).toBe(507);
    });

    it('a login never returns to a foreign site', async () => {
        const go = async (ret: string) => {
            const res = await fetch(
                `${BASE}/auth/fake?name=ret${Math.random().toString(36).slice(2, 8)}&return=${encodeURIComponent(ret)}`,
                { redirect: 'manual' });
            expect(res.status).toBe(302);
            return new URL(res.headers.get('location') ?? '').origin;
        };
        expect(await go('https://evil.example/steal')).toBe(BASE);
        expect(await go('https://allowed.example/x')).toBe('https://allowed.example');
        expect(await go('http://localhost:9000/')).toBe('http://localhost:9000');
    });
});

describe('E60.2 session key', () => {
    it('a session id is claimed once; the key is not handed out twice', async () => {
        const id = sid();
        const first = await fetch(`${BASE}/session/${id}/claim`, { method: 'POST' });
        expect(first.status).toBe(200);
        const { key } = await first.json() as { key: string };
        expect(key.length).toBeGreaterThanOrEqual(24);

        const stranger = await fetch(`${BASE}/session/${id}/claim`, { method: 'POST' });
        expect(stranger.status).toBe(409);
        expect(JSON.stringify(await stranger.json())).not.toContain(key);

        const owner = await fetch(`${BASE}/session/${id}/claim`, { method: 'POST', headers: { 'x-session-key': key } });
        expect(owner.status).toBe(200);
        expect((await owner.json() as any).key).toBeUndefined();
    });

    it('reading or writing a session needs its key', async () => {
        const id = sid();
        const key = await keyed.keyFor(id);
        await keyed(`${BASE}/session/${id}`, json({ name: 'Owner', trackId: 't1' }));

        for (const headers of [{}, { 'x-session-key': 'wrong' }] as Array<Record<string, string>>) {
            expect((await fetch(`${BASE}/session/${id}`, { headers })).status).toBe(401);
            expect((await fetch(`${BASE}/session/${id}`, json({ name: 'Hijacked' }, headers))).status).toBe(401);
            expect((await fetch(`${BASE}/session/${id}/best-lap`, json({
                trackId: 't1', bestMs: 2000, pathDownsampled: [], ghostFrames: [],
            }, headers))).status).toBe(401);
        }
        // An id nobody claimed is refused too (no key exists for it).
        expect((await fetch(`${BASE}/session/${sid()}`, json({ name: 'x' }))).status).toBe(401);

        const snap = await (await fetch(`${BASE}/session/${id}`, { headers: { 'x-session-key': key } })).json() as any;
        expect(snap.name).toBe('Owner');
    });

    it('the unload beacon may carry the key in the body', async () => {
        const id = sid();
        const key = await keyed.keyFor(id);
        const res = await fetch(`${BASE}/session/${id}`, json({ name: 'Beacon', sessionKey: key }));
        expect(res.status).toBe(200);
        const snap = await (await keyed(`${BASE}/session/${id}`)).json() as any;
        expect(snap.name).toBe('Beacon');
    });

    it('every room call needs the key of the session it names', async () => {
        const host = sid();
        const guest = sid();
        const guestKey = await keyed.keyFor(guest);
        await keyed.keyFor(host);

        // create
        expect((await fetch(`${BASE}/rooms`, json({ name: 'r', hostSessionId: host }))).status).toBe(401);
        expect((await fetch(`${BASE}/rooms`, json({ name: 'r', hostSessionId: host }, { 'x-session-key': guestKey }))).status).toBe(401);
        const created = await keyed(`${BASE}/rooms`, json({ name: 'r', hostSessionId: host, currentTrackId: 't1' }));
        expect(created.status).toBe(200);
        const { id: roomId } = await created.json() as { id: string };
        await keyed(`${BASE}/rooms/${roomId}/join`, json({ sessionId: guest }));

        // A stranger who only knows the (public) host id — with no key, and with his own key.
        const calls: Array<[string, any]> = [
            ['join', { sessionId: host }],
            ['settings', { sessionId: host, name: 'Taken over' }],
            ['track', { sessionId: host, trackId: 't_evil' }],
            ['race/start', { sessionId: host }],
            ['race/abort', { sessionId: host }],
            ['leave', { sessionId: host }],
        ];
        for (const [pathPart, body] of calls) {
            for (const headers of [{}, { 'x-session-key': guestKey }] as Array<Record<string, string>>) {
                const res = await fetch(`${BASE}/rooms/${roomId}/${pathPart}`, json(body, headers));
                expect([pathPart, res.status]).toEqual([pathPart, 401]);
            }
        }

        const room = await (await fetch(`${BASE}/rooms/${roomId}`)).json() as any;
        expect(room).toMatchObject({ name: 'r', hostSessionId: host, currentTrackId: 't1', participantCount: 2 });
        await keyed(`${BASE}/rooms/${roomId}/leave`, json({ sessionId: host }));
        await keyed(`${BASE}/rooms/${roomId}/leave`, json({ sessionId: guest }));
    });
});
