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
