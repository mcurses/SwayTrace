const express = require('express');
const http = require('http');
const cors = require('cors');
const WS = require('ws');
const protobuf = require('protobufjs');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { performance: perfHooks } = require('perf_hooks');
import { SessionStore } from './src/server/sessionStore';

const app = express();
const server = http.createServer(app);

app.use(cors());
// P057 — bumped from 1mb. A single `jitterMark` event is ~55KB (240
// frames × ~13 fields). When users tap J multiple times in quick
// succession, multiple marks get batched into one POST body and
// blow past the old 1mb cap → silent 413, no entries land in the log.
app.use(express.json({ limit: '10mb' }));

const wss = new WS.Server({ server, path: '/ws' });

let PlayerState = null;
const seqMap = new Map();

// E21.5 — server-authoritative collectibles. Always MAX_ALIVE entries.
// Each carries an opaque server-assigned id + a seed clients use to
// compute world XY locally (server stays stateless w.r.t. track data).
const COLLECTIBLE_MAX_ALIVE = 2;
const collectibles: { id: string; seed: number }[] = [];
function newCollectible(): { id: string; seed: number } {
    return {
        id: Math.random().toString(36).slice(2, 10),
        seed: (Math.random() * 0xffffffff) >>> 0,
    };
}
for (let i = 0; i < COLLECTIBLE_MAX_ALIVE; i++) collectibles.push(newCollectible());
// Queue of pickup positions to attach to the next broadcast (so all
// clients render the burst at the same world coord). Reset after each
// broadcast. For v1 (~30 Hz traffic) a single-entry queue is enough;
// `repeated` in the proto handles bursts arriving in the same tick.
// P068 — also carries the picker's velocity so the burst inherits
// momentum on every client.
let pendingBurstQueue: { x: number; y: number; vx: number; vy: number }[] = [];
// E29.3 — lap-finish events buffered per tick, attached to outbound
// broadcast. Mirror of pendingBurstQueue. Server stamps finishServerMs
// when it receives the event (clients' wall clocks aren't trusted).
let pendingLapFinishes: Array<{
    playerId: string; playerName: string; trackId: string;
    lapMs: number; lapNumber: number; finishServerMs: number;
}> = [];

protobuf.load(path.join(__dirname, 'src', 'assets', 'player.proto'), (err, root) => {
    if (err) {
        console.error("Failed to load protobuf:", err);
        process.exit(1);
    }
    PlayerState = root.lookupType("PlayerState");
});

wss.on('connection', (ws) => {
    const iv = setInterval(() => { if (ws.readyState === WS.OPEN) ws.ping(); }, 30000);
    seqMap.set(ws, 0);

    ws.on('close', () => {
        clearInterval(iv);
        seqMap.delete(ws);
    });

    ws.on('message', (data) => {
        if (!PlayerState) {
            console.error("PlayerState not loaded yet");
            return;
        }

        try {
            const buffer = new Uint8Array(data);
            const message = PlayerState.decode(buffer);
            const playerState = PlayerState.toObject(message, {
                longs: String,
                enums: String,
                bytes: String,
            });

            const tServerMs = Math.floor(perfHooks.now());
            const seq = seqMap.get(ws) + 1;
            seqMap.set(ws, seq);

            playerState.tServerMs = tServerMs;
            playerState.seq = seq;

            // E21.5 — process the client's pickup request (if any) BEFORE
            // attaching the broadcast snapshot, so the new collectibles
            // list (with the replacement entry) is the one all clients
            // see in this same broadcast cycle. Race: if two clients
            // pickup the same id simultaneously, only the first arriving
            // here removes it; the loser's id-not-in-list is a no-op.
            const pickupId = playerState.collectiblePickupId || '';
            const pickupX = playerState.collectiblePickupX || 0;
            const pickupY = playerState.collectiblePickupY || 0;
            const pickupVx = playerState.collectiblePickupVx || 0;
            const pickupVy = playerState.collectiblePickupVy || 0;
            // Strip the request fields so we don't echo them back on
            // the broadcast (clients consume them only on outbound).
            playerState.collectiblePickupId = '';
            playerState.collectiblePickupX = 0;
            playerState.collectiblePickupY = 0;
            playerState.collectiblePickupVx = 0;
            playerState.collectiblePickupVy = 0;
            if (pickupId) {
                const idx = collectibles.findIndex((c) => c.id === pickupId);
                if (idx >= 0) {
                    collectibles.splice(idx, 1);
                    collectibles.push(newCollectible());
                    // Picker reported the orb's world XY + velocity; queue
                    // a burst event with momentum so every client renders
                    // it traveling in the picker's direction. The picker
                    // also renders locally immediately — duplicate visual
                    // on the picker is harmless.
                    pendingBurstQueue.push({ x: pickupX, y: pickupY, vx: pickupVx, vy: pickupVy });
                }
            }

            // E29.3 — drain incoming lap finishes (stamp the server
            // timestamp) into the pending broadcast queue. Clients on
            // the same trackId filter on their end before showing toasts.
            const incomingLaps = Array.isArray(playerState.lapFinishes) ? playerState.lapFinishes : [];
            if (incomingLaps.length > 0) {
                for (const lf of incomingLaps) {
                    pendingLapFinishes.push({
                        playerId: String(lf.playerId ?? ''),
                        playerName: String(lf.playerName ?? ''),
                        trackId: String(lf.trackId ?? ''),
                        lapMs: Number(lf.lapMs ?? 0),
                        lapNumber: Number(lf.lapNumber ?? 0),
                        finishServerMs: Date.now(),
                    });
                }
            }
            // Strip the inbound queue so we don't echo the sender's
            // unstamped copy back to themselves alongside the stamped
            // re-broadcast.
            playerState.lapFinishes = [];

            // E21.5 — attach the current collectibles snapshot + any
            // pending burst events to every outgoing broadcast.
            playerState.collectibles = collectibles.map((c) => ({ id: c.id, seed: c.seed }));
            playerState.collectibleBursts = pendingBurstQueue.slice();
            pendingBurstQueue = [];
            // E29.3 — attach any queued lap finishes to the broadcast.
            playerState.lapFinishes = pendingLapFinishes.slice();
            pendingLapFinishes = [];

            const stampedMessage = PlayerState.create(playerState);
            const stampedBuffer = PlayerState.encode(stampedMessage).finish();

            wss.clients.forEach((client) => {
                if (client.readyState === WS.OPEN) {
                    client.send(stampedBuffer);
                }
            });
        } catch (error) {
            console.error('Error processing message:', error);
        }
    });

    ws.on('error', (error) => {
        console.error('WebSocket error:', error);
    });
});

// --- Track sharing (E05) ---

const TRACKS_DIR = path.join(os.homedir(), '.swaytrace', 'tracks');
fs.mkdirSync(TRACKS_DIR, { recursive: true });

const SHARED_ID_PATTERN = /^[a-z0-9]{8,32}$/;
const MAX_LIST_RESULTS = 50;

function generateTrackId(): string {
    return Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-4);
}

function validateBundle(bundle: any): boolean {
    return !!bundle
        && typeof bundle === 'object'
        && typeof bundle.version === 'number'
        && typeof bundle.name === 'string'
        && bundle.name.length > 0 && bundle.name.length <= 80
        && typeof bundle.mapSize === 'object'
        && typeof bundle.mapSize.width === 'number'
        && typeof bundle.mapSize.height === 'number'
        && Array.isArray(bundle.centerPath)
        && typeof bundle.defaultWidth === 'number'
        && Array.isArray(bundle.widthProfile)
        && typeof bundle.resampleN === 'number'
        && typeof bundle.derived === 'object';
}

function trackPath(id: string): string | null {
    if (!SHARED_ID_PATTERN.test(id)) {
        return null;
    }
    return path.join(TRACKS_DIR, `${id}.json`);
}

app.post('/tracks', (req: any, res: any) => {
    const bundle = req.body;
    if (!validateBundle(bundle)) {
        return res.status(400).json({ error: 'invalid track bundle' });
    }

    const id = generateTrackId();
    const now = Date.now();
    const stored = {
        ...bundle,
        id,
        createdAt: now,
        updatedAt: now,
    };

    const dest = trackPath(id);
    if (!dest) {
        return res.status(500).json({ error: 'failed to derive storage path' });
    }
    fs.writeFileSync(dest, JSON.stringify(stored));

    res.json({ id, url: `/?track=${id}` });
});

app.get('/tracks/:id', (req: any, res: any) => {
    const filePath = trackPath(req.params.id);
    if (!filePath) {
        return res.status(400).json({ error: 'invalid track id' });
    }
    if (!fs.existsSync(filePath)) {
        return res.status(404).json({ error: 'not found' });
    }
    try {
        const data = fs.readFileSync(filePath, 'utf8');
        res.type('application/json').send(data);
    } catch (err) {
        console.error('Failed to read track', req.params.id, err);
        res.status(500).json({ error: 'read failed' });
    }
});

app.get('/tracks', (_req: any, res: any) => {
    try {
        const entries = fs.readdirSync(TRACKS_DIR)
            .filter((f: string) => f.endsWith('.json'));

        const items = entries.map((file: string) => {
            try {
                const parsed = JSON.parse(fs.readFileSync(path.join(TRACKS_DIR, file), 'utf8'));
                return {
                    id: parsed.id,
                    name: parsed.name,
                    createdAt: parsed.createdAt,
                };
            } catch {
                return null;
            }
        }).filter((item: any) => item !== null);

        items.sort((a: any, b: any) => (b.createdAt || 0) - (a.createdAt || 0));
        res.json(items.slice(0, MAX_LIST_RESULTS));
    } catch (err) {
        console.error('Failed to list tracks', err);
        res.status(500).json({ error: 'list failed' });
    }
});

// --- Sessions (E28) ---
// Per-tab session identity (client lives in sessionStorage). Stores
// last-pose, carType, trackId, and per-track best laps + ghost frames
// so a tab reload re-enters the same state.

const SESSION_ID_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;
const SESSION_DB_DIR = path.join(os.homedir(), '.swaytrace');
fs.mkdirSync(SESSION_DB_DIR, { recursive: true });
const sessionStore = new SessionStore(path.join(SESSION_DB_DIR, 'sessions.db'));

app.get('/session/:id', (req: any, res: any) => {
    const id = req.params.id;
    if (!SESSION_ID_PATTERN.test(id)) {
        return res.status(400).json({ error: 'invalid session id' });
    }
    const snap = sessionStore.getSnapshot(id);
    if (!snap) return res.status(404).json({ error: 'not found' });
    res.json(snap);
});

app.post('/session/:id', (req: any, res: any) => {
    const id = req.params.id;
    if (!SESSION_ID_PATTERN.test(id)) {
        return res.status(400).json({ error: 'invalid session id' });
    }
    const body = req.body ?? {};
    const patch: any = {};
    if (typeof body.trackId === 'string') patch.trackId = body.trackId;
    if (typeof body.carType === 'string') patch.carType = body.carType;
    if (typeof body.name === 'string') patch.name = body.name;
    if (body.lastPose && typeof body.lastPose === 'object'
        && typeof body.lastPose.x === 'number' && typeof body.lastPose.y === 'number'
        && typeof body.lastPose.angle === 'number' && typeof body.lastPose.layer === 'number') {
        patch.lastPose = {
            x: body.lastPose.x, y: body.lastPose.y,
            angle: body.lastPose.angle, layer: body.lastPose.layer,
        };
    }
    sessionStore.upsertSession(id, patch, Date.now());
    res.json({ ok: true });
});

app.get('/leaderboard/:trackId', (req: any, res: any) => {
    const trackId = req.params.trackId;
    if (typeof trackId !== 'string' || trackId.length === 0 || trackId.length > 64) {
        return res.status(400).json({ error: 'invalid trackId' });
    }
    const limitRaw = req.query?.limit;
    const limit = typeof limitRaw === 'string' ? parseInt(limitRaw, 10) : 10;
    const top = sessionStore.topLapsForTrack(trackId, Number.isFinite(limit) ? limit : 10);
    res.json({ trackId, entries: top });
});

app.post('/session/:id/best-lap', (req: any, res: any) => {
    const id = req.params.id;
    if (!SESSION_ID_PATTERN.test(id)) {
        return res.status(400).json({ error: 'invalid session id' });
    }
    const body = req.body ?? {};
    if (typeof body.trackId !== 'string' || typeof body.bestMs !== 'number'
        || !Array.isArray(body.pathDownsampled) || !Array.isArray(body.ghostFrames)) {
        return res.status(400).json({ error: 'invalid best-lap payload' });
    }
    const accepted = sessionStore.upsertBestLap(id, {
        trackId: body.trackId,
        bestMs: body.bestMs,
        pathDownsampled: body.pathDownsampled,
        ghostFrames: body.ghostFrames,
    }, Date.now());
    res.json({ ok: true, accepted });
});

// --- World clock (P089) ---
// Pinned at server boot. All clients derive time-of-day from
// `(Date.now() - worldStartEpochMs) / DAY_DURATION_MS) % 1` so they
// all see the same sky and reload doesn't snap the clock.
const WORLD_START_EPOCH_MS = Date.now();
const WORLD_CYCLE_MS = 300_000; // matches src/lighting/DayCycle.ts DAY_DURATION_MS

app.get('/world-clock', (_req: any, res: any) => {
    res.json({
        worldStartEpochMs: WORLD_START_EPOCH_MS,
        cycleMs: WORLD_CYCLE_MS,
        serverNow: Date.now(),
    });
});

app.get('/healthz', (_req: any, res: any) => res.send('ok'));

// --- Live debug log (E14 follow-up) ---
// Client emits batched events when ?debug=1 is set. We append JSONL to a
// per-server-restart file so I can tail it while the user plays.

const LIVE_DEBUG_DIR = path.join(__dirname, 'logs', 'live-debug');
fs.mkdirSync(LIVE_DEBUG_DIR, { recursive: true });
const LIVE_DEBUG_FILE = path.join(LIVE_DEBUG_DIR, `session-${Date.now()}.jsonl`);
const liveDebugStream = fs.createWriteStream(LIVE_DEBUG_FILE, { flags: 'a' });
liveDebugStream.write(JSON.stringify({ t: Date.now(), kind: 'server-start', file: LIVE_DEBUG_FILE }) + '\n');

app.post('/debug-log', (req: any, res: any) => {
    const events = Array.isArray(req.body?.events) ? req.body.events : null;
    if (!events) {
        return res.status(400).json({ error: 'expected { events: [...] }' });
    }
    const tServer = Date.now();
    const lines = events.map((e: any) => JSON.stringify({ ...e, tServer })).join('\n') + '\n';
    liveDebugStream.write(lines);
    res.json({ ok: true, accepted: events.length });
});

app.get('/debug-log/file', (_req: any, res: any) => {
    res.json({ file: LIVE_DEBUG_FILE });
});

const PORT = Number(process.env.PORT) || 3000;
server.listen(PORT, () => {
    console.log(`Listening on port ${PORT}`);
    console.log(`Live debug log: ${LIVE_DEBUG_FILE}`);
});

export {};
