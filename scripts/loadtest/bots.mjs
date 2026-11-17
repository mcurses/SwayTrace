/**
 * E58.2 — protobuf bot load test (no browsers).
 *
 *   node scripts/loadtest/bots.mjs [--bots=20] [--seconds=10] [--url=ws://localhost:3000/ws]
 *
 * All bots join one room (REST) and stream PlayerState at ~30 Hz. Each
 * bot measures ECHO latency: it stamps tMs on send and, when its own
 * broadcast comes back, records now - tMs. Reports p50/p95/max latency,
 * send/receive counts, and the server /healthz hardening counters.
 *
 * Pass criterion (playtest scale): p95 echo < 100 ms on localhost.
 *
 * NOTE: all bots share one IP — start the server with
 * SWAYTRACE_WS_PER_IP=64 (the production per-IP cap is 8).
 */

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const WebSocket = require('ws');
const protobuf = require('protobufjs');

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const args = Object.fromEntries(process.argv.slice(2)
    .filter(a => a.startsWith('--'))
    .map(a => { const [k, v] = a.slice(2).split('='); return [k, v ?? '1']; }));

const BOTS = Number(args.bots ?? 20);
const SECONDS = Number(args.seconds ?? 10);
const WS_URL = args.url ?? 'ws://localhost:3000/ws';
const API = WS_URL.replace(/^ws/, 'http').replace(/\/ws$/, '');
const HZ = 30;

const root = await protobuf.load(path.join(__dirname, '..', '..', 'src', 'assets', 'player.proto'));
const PlayerState = root.lookupType('PlayerState');

// One shared room so every bot's traffic is broadcast to all others.
// E60.2 — every session-naming call carries the key the server issued for it.
async function claimKey(sessionId) {
    const res = await fetch(`${API}/session/${sessionId}/claim`, { method: 'POST' });
    const { key } = await res.json();
    if (!key) throw new Error(`could not claim a key for ${sessionId} (HTTP ${res.status})`);
    return key;
}
const jsonHeaders = (key) => ({ 'content-type': 'application/json', 'x-session-key': key });

const hostSession = `bot0session${Date.now().toString(36)}`.slice(0, 24);
const hostKey = await claimKey(hostSession);
const createRes = await fetch(`${API}/rooms`, {
    method: 'POST', headers: jsonHeaders(hostKey),
    body: JSON.stringify({ name: 'Load Test', hostSessionId: hostSession, currentTrackId: 'loadtest', isPublic: false }),
});
const { id: roomId } = await createRes.json();
await fetch(`${API}/rooms/${roomId}/settings`, {
    method: 'POST', headers: jsonHeaders(hostKey),
    body: JSON.stringify({ sessionId: hostSession, maxPlayers: 16 }),
});
console.log(`room ${roomId} — ${BOTS} bots × ${SECONDS}s @ ${HZ}Hz → ${WS_URL}`);

const latencies = [];
let sent = 0, received = 0, echoes = 0;

async function runBot(i) {
    const sessionId = i === 0 ? hostSession : `bot${i}session${Date.now().toString(36)}`.slice(0, 24);
    const key = i === 0 ? hostKey : await claimKey(sessionId);
    if (i > 0) {
        await fetch(`${API}/rooms/${roomId}/join`, {
            method: 'POST', headers: jsonHeaders(key),
            body: JSON.stringify({ sessionId }),
        });
    }
    const ws = new WebSocket(`${WS_URL}?session=${sessionId}&key=${encodeURIComponent(key)}`);
    await new Promise((res, rej) => { ws.on('open', res); ws.on('error', rej); });

    ws.on('message', (data, isBinary) => {
        if (!isBinary) return;
        received++;
        try {
            const msg = PlayerState.toObject(PlayerState.decode(new Uint8Array(data)));
            if (msg.id === sessionId && msg.tMs) {
                echoes++;
                // tMs is uint32 on the wire — Date.now() truncates mod 2^32
                // (consistently on both ends), so compare in that ring.
                const now32 = Date.now() % 2 ** 32;
                let dt = now32 - Number(msg.tMs);
                if (dt < 0) dt += 2 ** 32; // wrap guard
                latencies.push(dt);
            }
        } catch { /* ignore */ }
    });

    let angle = i;
    const iv = setInterval(() => {
        angle += 0.05;
        const payload = PlayerState.create({
            id: sessionId,
            name: `bot${i}`,
            car: { position: { x: 1000 + 300 * Math.cos(angle), y: 1000 + 300 * Math.sin(angle) }, vx: 5, vy: 0, angle, angVel: 0.05, drifting: false },
            score: { frameScore: 0, driftScore: 0, highScore: 0 },
            tMs: Date.now(),
            trackId: 'loadtest',
            carType: 'default',
            roomId,
        });
        ws.send(PlayerState.encode(payload).finish());
        sent++;
    }, 1000 / HZ);

    await new Promise((r) => setTimeout(r, SECONDS * 1000));
    clearInterval(iv);
    ws.close();
}

await Promise.all(Array.from({ length: BOTS }, (_, i) => runBot(i)));

latencies.sort((a, b) => a - b);
const pct = (p) => latencies.length ? latencies[Math.min(latencies.length - 1, Math.floor(p * latencies.length))] : null;
const health = await (await fetch(`${API}/healthz`)).json().catch(() => null);

const report = {
    bots: BOTS, seconds: SECONDS, hz: HZ,
    sent, received, echoes,
    echoLatencyMs: { p50: pct(0.5), p95: pct(0.95), max: latencies.at(-1) ?? null, samples: latencies.length },
    hardening: health?.hardening ?? null,
};
console.log(JSON.stringify(report, null, 2));

const pass = (report.echoLatencyMs.p95 ?? Infinity) < 100 && echoes > BOTS * SECONDS * HZ * 0.5;
console.log(pass ? 'PASS — p95 echo < 100ms' : 'FAIL — see report');
process.exit(pass ? 0 : 1);
