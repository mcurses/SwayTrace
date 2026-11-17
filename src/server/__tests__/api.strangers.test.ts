/**
 * E60 — "safe for strangers" drills against a real server process:
 * every rule that stops a visitor with curl gets a test here. Runs on
 * its own port (3094) with a tmp data dir.
 */

import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { ChildProcess, spawn } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import protobuf from 'protobufjs';
import WebSocket from 'ws';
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
            // E60.4 — short grace so presence can be tested; long enough for the
            // socket-less room tests above it to finish.
            SWAYTRACE_PRESENCE_GRACE_MS: '1500',
            SWAYTRACE_PRESENCE_SWEEP_MS: '100',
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

describe('E60.3 socket identity and server-checked rooms', () => {
    const WS = `ws://127.0.0.1:${PORT}/ws`;
    let PlayerState: protobuf.Type;

    beforeAll(async () => {
        const root = await protobuf.load(join(__dirname, '..', '..', 'assets', 'player.proto'));
        PlayerState = root.lookupType('PlayerState');
    });

    interface Peer { ws: WebSocket; id: string; frames: any[] }

    function closeCodeOf(url: string): Promise<number> {
        return new Promise((resolve) => {
            const ws = new WebSocket(url);
            ws.on('close', (code) => resolve(code));
            ws.on('error', () => { /* close follows */ });
        });
    }

    async function peer(id = sid()): Promise<Peer> {
        const key = await keyed.keyFor(id);
        const ws = new WebSocket(`${WS}?session=${id}&key=${encodeURIComponent(key)}`);
        const p: Peer = { ws, id, frames: [] };
        ws.on('message', (data, isBinary) => {
            if (!isBinary) return;
            p.frames.push(PlayerState.toObject(PlayerState.decode(new Uint8Array(data as Buffer))));
        });
        await new Promise<void>((resolve, reject) => { ws.on('open', () => resolve()); ws.on('error', reject); });
        return p;
    }

    function send(p: Peer, fields: Record<string, unknown>): void {
        p.ws.send(PlayerState.encode(PlayerState.create(fields)).finish());
    }

    const settle = () => new Promise((r) => setTimeout(r, 250));

    it('a socket without a valid session id and key is closed with 1008', async () => {
        const id = sid();
        await keyed.keyFor(id);
        expect(await closeCodeOf(WS)).toBe(1008);
        expect(await closeCodeOf(`${WS}?session=${id}`)).toBe(1008);
        expect(await closeCodeOf(`${WS}?session=${id}&key=wrong`)).toBe(1008);
        expect(await closeCodeOf(`${WS}?session=${sid()}&key=anything`)).toBe(1008);
    });

    it('the sender id of a frame and of its lap finishes is the socket\'s session, whatever the frame says', async () => {
        const a = await peer();
        send(a, {
            id: 'someone-else', tMs: 5,
            lapFinishes: [{ playerId: 'someone-else', playerName: 'Fake', trackId: 't1', lapMs: 30000, lapNumber: 1 }],
        });
        await settle();
        expect(a.frames.length).toBe(1);
        expect(a.frames[0].id).toBe(a.id);
        expect(a.frames[0].lapFinishes.map((l: any) => l.playerId)).toEqual([a.id]);
        a.ws.close();
    });

    it('a frame reaches a room only if the sender is a member of it; no frame reaches every socket', async () => {
        const host = await peer();
        const guest = await peer();
        const outsider = await peer();
        const created = await keyed(`${BASE}/rooms`, json({ name: 'ws room', hostSessionId: host.id, currentTrackId: 't1' }));
        const { id: roomId } = await created.json() as { id: string };
        await keyed(`${BASE}/rooms/${roomId}/join`, json({ sessionId: guest.id }));

        // Members announce the room; the outsider stays in its private session.
        send(host, { id: host.id, roomId, tMs: 1 });
        send(guest, { id: guest.id, roomId, tMs: 2 });
        send(outsider, { id: outsider.id, tMs: 3 });
        await settle();
        for (const p of [host, guest, outsider]) p.frames.length = 0;

        // Members see each other.
        send(host, { id: host.id, roomId, tMs: 10 });
        await settle();
        expect(guest.frames.map((f) => f.id)).toEqual([host.id]);
        expect(outsider.frames).toEqual([]);

        // The outsider names the room without being in it: nobody else gets the frame.
        send(outsider, { id: host.id, roomId, tMs: 666 });
        // ...and tries the old "no room at all" broadcast.
        send(outsider, { id: '', roomId: '', tMs: 667 });
        // ...and another player's private session.
        send(outsider, { id: outsider.id, roomId: guest.id, tMs: 668 });
        await settle();
        expect(host.frames.filter((f) => f.tMs >= 666)).toEqual([]);
        expect(guest.frames.filter((f) => f.tMs >= 666)).toEqual([]);
        // The sender still gets its own echo (time sync depends on it).
        expect(outsider.frames.map((f) => f.tMs)).toEqual([666, 667, 668]);
        expect(outsider.frames.every((f) => f.id === outsider.id)).toBe(true);

        // After leaving, the former member is out again.
        await keyed(`${BASE}/rooms/${roomId}/leave`, json({ sessionId: guest.id }));
        host.frames.length = 0;
        send(guest, { id: guest.id, roomId, tMs: 700 });
        send(host, { id: host.id, roomId, tMs: 701 });
        await settle();
        expect(host.frames.map((f) => f.tMs)).toEqual([701]);
        expect(guest.frames.filter((f) => f.tMs === 701)).toEqual([]);

        await keyed(`${BASE}/rooms/${roomId}/leave`, json({ sessionId: host.id }));
        for (const p of [host, guest, outsider]) p.ws.close();
    });
});

describe('E60.4 rooms follow presence', () => {
    const WS = `ws://127.0.0.1:${PORT}/ws`;

    async function socket(id: string): Promise<{ ws: WebSocket; texts: any[] }> {
        const key = await keyed.keyFor(id);
        const ws = new WebSocket(`${WS}?session=${id}&key=${encodeURIComponent(key)}`);
        const texts: any[] = [];
        ws.on('message', (data, isBinary) => { if (!isBinary) texts.push(JSON.parse(String(data))); });
        await new Promise<void>((resolve, reject) => { ws.on('open', () => resolve()); ws.on('error', reject); });
        return { ws, texts };
    }
    const roomOf = async (roomId: string) => {
        const res = await fetch(`${BASE}/rooms/${roomId}`);
        return res.status === 200 ? await res.json() as any : null;
    };
    const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

    it('a member whose socket is gone longer than the grace period leaves; a gone host hands over', async () => {
        const host = sid();
        const guest = sid();
        const h = await socket(host);
        const g = await socket(guest);
        const created = await keyed(`${BASE}/rooms`, json({ name: 'presence', hostSessionId: host, currentTrackId: 't1' }));
        const { id: roomId } = await created.json() as { id: string };
        await keyed(`${BASE}/rooms/${roomId}/join`, json({ sessionId: guest }));

        h.ws.close();
        await waitFor(async () => (await roomOf(roomId))?.participantCount === 1, 5000);
        const room = await roomOf(roomId);
        expect(room.hostSessionId).toBe(guest);
        expect(g.texts.map((t) => t.type)).toEqual(expect.arrayContaining(['member-left', 'host-changed']));

        // The one who was removed comes back and takes a seat again.
        const back = await socket(host);
        expect((await keyed(`${BASE}/rooms/${roomId}/join`, json({ sessionId: host }))).status).toBe(200);
        expect((await roomOf(roomId)).participantCount).toBe(2);

        // The last members go: the room closes.
        back.ws.close();
        g.ws.close();
        await waitFor(async () => (await roomOf(roomId)) === null, 5000);
    }, 20000);

    it('a member who reconnects within the grace period keeps the seat', async () => {
        const host = sid();
        const first = await socket(host);
        const created = await keyed(`${BASE}/rooms`, json({ name: 'blip', hostSessionId: host }));
        const { id: roomId } = await created.json() as { id: string };

        first.ws.close();
        await sleep(700);
        const second = await socket(host);
        await sleep(1800); // well past the grace period, measured from the drop
        const room = await roomOf(roomId);
        expect(room).toMatchObject({ hostSessionId: host, participantCount: 1 });
        second.ws.close();
    }, 20000);

    it('a member who joined without ever opening a socket does not hold the seat forever', async () => {
        const host = sid();
        const created = await keyed(`${BASE}/rooms`, json({ name: 'curl only', hostSessionId: host }));
        const { id: roomId } = await created.json() as { id: string };
        expect(await roomOf(roomId)).not.toBeNull();
        await waitFor(async () => (await roomOf(roomId)) === null, 5000);
    }, 20000);
});

describe('E60.5 laps and pickups stay in their room; impossible laps are refused', () => {
    const WS = `ws://127.0.0.1:${PORT}/ws`;
    const LONG_TRACK = 'longtrack60';
    let PlayerState: protobuf.Type;

    beforeAll(async () => {
        const root = await protobuf.load(join(__dirname, '..', '..', 'assets', 'player.proto'));
        PlayerState = root.lookupType('PlayerState');
        // A shared track whose centre line is 360 000 px: no lap under 6 s.
        const side = 120_000;
        await mkdir(join(dataDir, 'tracks'), { recursive: true });
        await writeFile(join(dataDir, 'tracks', `${LONG_TRACK}.json`), JSON.stringify({
            id: LONG_TRACK, name: 'long',
            centerPath: [{ x: 0, y: 0 }, { x: side, y: 0 }, { x: side, y: side }, { x: 0, y: side }],
        }));
    });

    interface Peer { ws: WebSocket; id: string; frames: any[] }
    async function peer(id = sid()): Promise<Peer> {
        const key = await keyed.keyFor(id);
        const ws = new WebSocket(`${WS}?session=${id}&key=${encodeURIComponent(key)}`);
        const p: Peer = { ws, id, frames: [] };
        ws.on('message', (data, isBinary) => {
            if (!isBinary) return;
            p.frames.push(PlayerState.toObject(PlayerState.decode(new Uint8Array(data as Buffer)), { defaults: true, arrays: true }));
        });
        await new Promise<void>((resolve, reject) => { ws.on('open', () => resolve()); ws.on('error', reject); });
        return p;
    }
    const send = (p: Peer, fields: Record<string, unknown>) =>
        p.ws.send(PlayerState.encode(PlayerState.create(fields)).finish());
    const settle = () => new Promise((r) => setTimeout(r, 250));
    /** Sends one frame and returns the echo the sender gets for it. */
    async function roundTrip(p: Peer, fields: Record<string, unknown>): Promise<any> {
        p.frames.length = 0;
        send(p, fields);
        await waitFor(async () => p.frames.some((f) => f.id === p.id), 3000);
        return p.frames.find((f) => f.id === p.id);
    }
    const lapsSeen = (p: Peer) => p.frames.flatMap((f) => f.lapFinishes ?? []);

    it('a lap finished in one room is not handed to another room or to a private session', async () => {
        const a = await peer();
        const loner = await peer();
        await roundTrip(a, { tMs: 1, lapFinishes: [{ trackId: 't1', lapMs: 30_000, lapNumber: 1 }] });
        // The loner's next frame used to pick up whatever was queued server-wide.
        send(a, { tMs: 2, lapFinishes: [{ trackId: 't1', lapMs: 31_000, lapNumber: 2 }] });
        await roundTrip(loner, { tMs: 3 });
        await settle();
        expect(lapsSeen(loner)).toEqual([]);
        a.ws.close(); loner.ws.close();
    });

    it('announces a lap under the name the server knows, not the one in the frame', async () => {
        const a = await peer();
        await keyed(`${BASE}/session/${a.id}`, json({ name: 'Real Name' }));
        const echo = await roundTrip(a, { tMs: 1, lapFinishes: [{ playerName: 'Somebody Famous', trackId: 't1', lapMs: 30_000, lapNumber: 1 }] });
        expect(echo.lapFinishes.map((l: any) => l.playerName)).toEqual(['Real Name']);
        a.ws.close();
    });

    it('a lap faster than the track allows is not announced, an honest one is', async () => {
        const a = await peer();
        const echo = await roundTrip(a, {
            tMs: 1,
            lapFinishes: [
                { trackId: 't1', lapMs: 500, lapNumber: 1 },          // under the 1 s floor
                { trackId: LONG_TRACK, lapMs: 5_000, lapNumber: 2 },  // under this track's 6 s
                { trackId: LONG_TRACK, lapMs: 6_500, lapNumber: 3 },
                { trackId: 't1', lapMs: 1_500, lapNumber: 4 },        // fine on a track without a file
            ],
        });
        expect(echo.lapFinishes.map((l: any) => l.lapNumber)).toEqual([3, 4]);
        a.ws.close();
    });

    it('a best lap faster than the track allows is not stored', async () => {
        const id = sid();
        const post = (trackId: string, bestMs: number) => keyed(`${BASE}/session/${id}/best-lap`,
            json({ trackId, bestMs, pathDownsampled: [], ghostFrames: [] }));
        expect((await post(LONG_TRACK, 5_000)).status).toBe(400);
        expect((await post(LONG_TRACK, 6_500)).status).toBe(200);
        expect((await post('t1', 1_500)).status).toBe(200);
        const board = await (await fetch(`${BASE}/leaderboard/${LONG_TRACK}`)).json() as any;
        expect(board.entries.map((e: any) => e.bestMs)).toEqual([6_500]);
    });

    it('a lap that is too fast does not count in a room race', async () => {
        const host = await peer();
        const created = await keyed(`${BASE}/rooms`, json({ name: 'race', hostSessionId: host.id, currentTrackId: LONG_TRACK }));
        const { id: roomId } = await created.json() as { id: string };
        const texts: any[] = [];
        host.ws.on('message', (data, isBinary) => { if (!isBinary) texts.push(JSON.parse(String(data))); });
        const started = await keyed(`${BASE}/rooms/${roomId}/race/start`, json({ sessionId: host.id, durationMs: 60_000 }));
        expect(started.status).toBe(200);
        await new Promise((r) => setTimeout(r, 5300)); // countdown
        await roundTrip(host, { roomId, tMs: 1, lapFinishes: [{ trackId: LONG_TRACK, lapMs: 2_000, lapNumber: 1 }] });
        await roundTrip(host, { roomId, tMs: 2, lapFinishes: [{ trackId: LONG_TRACK, lapMs: 7_000, lapNumber: 2 }] });
        await settle();
        const last = texts.filter((t) => t.kind === 'race-event').pop();
        const mine = last.race.standings.find((r: any) => r.playerId === host.id);
        expect(mine).toMatchObject({ lapCount: 1, bestLapMs: 7_000 });
        host.ws.close();
    }, 20000);

    it('every room has its own pickups; picking one up changes only that room', async () => {
        const a = await peer();
        const b = await peer();
        const idsOf = (f: any) => f.collectibles.map((c: any) => c.id);
        const aBefore = idsOf(await roundTrip(a, { tMs: 1 }));
        const bBefore = idsOf(await roundTrip(b, { tMs: 1 }));
        expect(aBefore.length).toBe(2);
        expect(aBefore).not.toEqual(bBefore);

        // b cannot take a's pickup.
        const bAfterForeign = await roundTrip(b, { tMs: 2, collectiblePickupId: aBefore[0], collectiblePickupX: 5, collectiblePickupY: 6 });
        expect(idsOf(bAfterForeign)).toEqual(bBefore);
        expect(bAfterForeign.collectibleBursts).toEqual([]);
        expect(idsOf(await roundTrip(a, { tMs: 2 }))).toEqual(aBefore);

        // a takes its own: replaced there, burst shown there, b untouched.
        const aAfter = await roundTrip(a, { tMs: 3, collectiblePickupId: aBefore[0], collectiblePickupX: 5, collectiblePickupY: 6 });
        expect(idsOf(aAfter)).not.toContain(aBefore[0]);
        expect(aAfter.collectibleBursts.length).toBe(1);
        const bLater = await roundTrip(b, { tMs: 4 });
        expect(idsOf(bLater)).toEqual(bBefore);
        expect(bLater.collectibleBursts).toEqual([]);
        a.ws.close(); b.ws.close();
    });
});
