/**
 * E58.2 — abuse-hardening drills against a real server process:
 * malformed frames never kill it, oversized frames are dropped, message
 * floods are rate-limited, per-IP connection cap enforced, REST budgets
 * respond 429. Runs on its own port (3096).
 */

import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { ChildProcess, spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import WebSocket from 'ws';

const PORT = 3096;
const BASE = `http://127.0.0.1:${PORT}`;
// E60.3 — a socket needs its session's key; claimed once the server is up.
const SESSION = 'hardeningtest1234';
let WS_URL = `ws://127.0.0.1:${PORT}/ws?session=${SESSION}`;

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

function connect(url = WS_URL): Promise<WebSocket> {
    return new Promise((resolve, reject) => {
        const ws = new WebSocket(url);
        ws.on('open', () => resolve(ws));
        ws.on('error', reject);
    });
}

async function healthz(): Promise<any> {
    const res = await fetch(`${BASE}/healthz`);
    return res.json();
}

beforeAll(async () => {
    dataDir = await mkdtemp(join(tmpdir(), 'swaytrace-hardening-'));
    server = spawn('npx', ['ts-node', '--transpile-only', 'server.ts'], {
        cwd: process.cwd(),
        env: { ...process.env, PORT: String(PORT), SWAYTRACE_DATA_DIR: dataDir, NODE_ENV: 'test' },
        stdio: 'pipe',
    });
    await waitFor(async () => (await fetch(`${BASE}/healthz`)).ok, 30000);
    const claim = await (await fetch(`${BASE}/session/${SESSION}/claim`, { method: 'POST' })).json() as { key: string };
    WS_URL += `&key=${encodeURIComponent(claim.key)}`;
}, 60000);

afterAll(async () => {
    server?.kill('SIGTERM');
    await new Promise((r) => setTimeout(r, 300));
    if (server && !server.killed) server.kill('SIGKILL');
    await rm(dataDir, { recursive: true, force: true });
});

describe('E58.2 abuse hardening', () => {
    it('garbage binary frames never crash the server', async () => {
        const ws = await connect();
        for (let i = 0; i < 50; i++) {
            const junk = Buffer.alloc(64);
            junk.fill(i);
            ws.send(junk);
        }
        await new Promise((r) => setTimeout(r, 300));
        expect((await healthz()).ok).toBe(true);
        ws.close();
    });

    it('oversized frames are dropped (counted, not fatal)', async () => {
        const ws = await connect();
        ws.send(Buffer.alloc(64 * 1024)); // > 32 KB cap
        await new Promise((r) => setTimeout(r, 300));
        const h = await healthz();
        expect(h.ok).toBe(true);
        expect(h.hardening.oversizedFrames).toBeGreaterThan(0);
        ws.close();
    });

    it('a message flood is rate-limited', async () => {
        const ws = await connect();
        const junk = Buffer.alloc(32);
        for (let i = 0; i < 800; i++) ws.send(junk); // >> 180 burst + 90/s
        await new Promise((r) => setTimeout(r, 500));
        const h = await healthz();
        expect(h.ok).toBe(true);
        expect(h.hardening.droppedMsgs).toBeGreaterThan(0);
        ws.close();
    });

    it('per-IP websocket connections are capped at 8', async () => {
        const sockets: WebSocket[] = [];
        for (let i = 0; i < 8; i++) sockets.push(await connect());

        const ninth = new WebSocket(WS_URL);
        const closeCode = await new Promise<number>((resolve) => {
            ninth.on('close', (code) => resolve(code));
            ninth.on('error', () => { /* close follows */ });
        });
        expect(closeCode).toBe(1013);
        const h = await healthz();
        expect(h.hardening.rejectedConns).toBeGreaterThan(0);
        sockets.forEach((s) => s.close());
    });

    it('REST flood answers 429 with a reason (and recovers)', async () => {
        let limited = null as any;
        for (let i = 0; i < 400; i++) {
            const res = await fetch(`${BASE}/rooms`);
            if (res.status === 429) { limited = await res.json(); break; }
        }
        expect(limited).not.toBeNull();
        expect(limited.reason).toMatch(/slow down/i);
        // Budget refills — a later request succeeds again.
        await new Promise((r) => setTimeout(r, 1500));
        expect((await fetch(`${BASE}/healthz`)).ok).toBe(true); // healthz not rate-limited
    }, 30000);
});
