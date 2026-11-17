import type { Request, Response } from 'express';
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
import { RoomStore } from './src/server/roomStore';
import { RoomPersistence } from './src/server/roomPersistence';
import { RaceMachine } from './src/server/raceMachine';
import { AccountStore } from './src/server/accountStore';
import { RateLimiter } from './src/server/rateLimiter';
import {
    AUTH_COOKIE_NAME, buildDiscordAuthUrl, buildGithubAuthUrl, buildState,
    exchangeDiscordCode, exchangeGithubCode, makeToken, parseCookies,
    verifyState, verifyToken,
} from './src/server/authService';
import { resolveClientIp } from './src/server/clientIp';
import { resolveFrameRoom } from './src/server/frameRouting';
import { PresenceTracker } from './src/server/presence';
import { LapBounds } from './src/server/lapBounds';
import { resolveAuthSecret } from './src/server/authSecret';
import { RoomChannels } from './src/server/roomChannels';
import { parseOriginList, pickReturnOrigin } from './src/server/returnOrigin';
import { writeFileAtomic } from './src/server/atomicWrite';
import { LogLimiter } from './src/server/logLimiter';
import { debugLogEnabled } from './src/server/debugLogFlag';

const app = express();
const server = http.createServer(app);

app.use(cors());
// P090 — split body cap. `/debug-log` legitimately batches large
// telemetry blobs (a single jitterMark is ~55 KB; bursts can stack
// multiple per request), so it keeps the legacy 10 MB ceiling. Every
// other endpoint drops to 1 MB so a malicious client can't smuggle a
// 10 GB track or a 10 h ghost through the global parser.
// E60.1 — the debug log is a development tool: on in any non-production
// run, in production only with SWAYTRACE_DEBUG_LOG=1. When off, the
// endpoint does not exist and nothing is parsed or written.
const DEBUG_LOG_ENABLED = debugLogEnabled(process.env);
const DEBUG_LOG_MAX_FILE_BYTES = Number(process.env.SWAYTRACE_DEBUG_LOG_MAX_BYTES) || 200 * 1024 * 1024;
if (DEBUG_LOG_ENABLED) app.use('/debug-log', express.json({ limit: '10mb' }));

// E60.1 — a repeating error prints a few lines per minute, not one per frame.
const logLimiter = new LogLimiter(5, 60_000);
function logErrorLimited(kind: string, ...args: any[]): void {
    const slot = logLimiter.take(kind, Date.now());
    if (!slot) return;
    if (slot.suppressed > 0) console.error(`[${kind}] (${slot.suppressed} similar lines suppressed)`);
    console.error(`[${kind}]`, ...args);
}
app.use(express.json({ limit: '1mb' }));

// P090 — bounded inputs. Caps picked from realistic gameplay (longest
// real centerPath in the fixtures: ~600 nodes; longest authored ramp
// path < 2000 points; ghost replays at 60 Hz over a 1 h lap = 216 000
// frames, way past any sane PB — clamp to 10 000 to keep DB rows
// small). Reject loudly with 400 and a short reason so clients can
// surface a useful error.
const BUNDLE_LIMITS = {
    centerPath: 2000,
    widthProfile: 4000,
    terrainFeatures: 500,
    regions: 50,
    seamOverrides: 200,
};
const BEST_LAP_LIMITS = {
    minMs: 1000,           // 1 s — below this is a timing glitch, not a lap
    maxMs: 3_600_000,      // 1 h — above this nobody is racing
    pathDownsampled: 2000,
    ghostFrames: 10_000,
};
const POSE_BOUND = 1_000_000; // map sizes top out ~5 k; 1 M gives generous slack
const DEBUG_LOG_MAX_EVENTS = 5000;

const wss = new WS.Server({ server, path: '/ws' });

let PlayerState = null;
const seqMap = new Map();

// E21.5 — server-authoritative collectibles; E29.3 — lap-finish events
// buffered until the next outgoing frame. E60.5 — both per room (a
// private session is its own room), no longer one list for the server.
const roomChannels = new RoomChannels();

protobuf.load(path.join(__dirname, 'src', 'assets', 'player.proto'), (err, root) => {
    if (err) {
        console.error("Failed to load protobuf:", err);
        process.exit(1);
    }
    PlayerState = root.lookupType("PlayerState");
});

// E31.2 — per-WS connection room tracker. Server reads the last-known
// roomId from each incoming PlayerState and short-circuits the
// broadcast loop to only forward to peers in the same room. Default
// roomId = the client's own sessionId, so two clients in their own
// temp sessions never see each other (truly private, satisfies the
// "(i)" scope answer in the E31 design).
const roomIdByWs = new WeakMap<any, string>();

// E52.3 — sessionId → live socket, learned from the `?session=` query
// at connect time (same per-tab id the REST layer uses since the E52
// identity unification). Lets REST-triggered room changes push events
// to members without waiting for their next PlayerState.
const wsBySessionId = new Map<string, any>();

function pushRoomEvent(
    room: { id: string; participants: Set<string> },
    type: string,
    extra: { memberName?: string; summary?: any } = {},
): void {
    const payload = JSON.stringify({
        kind: 'room-event',
        type,
        roomId: room.id,
        memberName: extra.memberName,
        room: extra.summary,
    });
    for (const sid of room.participants) {
        const ws = wsBySessionId.get(sid);
        if (ws && ws.readyState === WS.OPEN) {
            ws.send(payload);
        }
    }
}

// E53.2 — per-room race machines. The machine clock is perfHooks.now()
// — the SAME clock that stamps tServerMs on every broadcast, so clients
// sync phase deadlines through their existing ServerTimeSync offset.
const raceMachineByRoomId = new Map<string, InstanceType<typeof RaceMachine>>();

function pushRaceEvent(roomId: string): void {
    const machine = raceMachineByRoomId.get(roomId);
    const room = roomStore.get(roomId);
    if (!machine || !room) return;
    const payload = JSON.stringify({
        kind: 'race-event',
        roomId,
        race: machine.snapshot(),
    });
    for (const sid of room.participants) {
        const memberWs = wsBySessionId.get(sid);
        if (memberWs && memberWs.readyState === WS.OPEN) {
            memberWs.send(payload);
        }
    }
}

/**
 * One member leaves a room and everyone still in it hears about it.
 * Shared by the leave call and the presence sweep (E60.4).
 */
function leaveRoomAndNotify(roomId: string, sessionId: string) {
    // E52.3 — capture the room BEFORE the mutation: when the last member
    // leaves the store deletes it, and the member list is still needed
    // to tell everyone it is gone.
    const preRoom = roomStore.get(roomId);
    const result = roomStore.leave(roomId, sessionId);
    if (result.ok !== true || !preRoom) return result;
    if (result.deleted) {
        pushRoomEvent(preRoom, 'room-closed');
        raceMachineByRoomId.delete(roomId); // E53.2
        return result;
    }
    pushRoomEvent(preRoom, 'member-left', {
        memberName: sessionStore.getNameForSession(sessionId) || 'player',
        summary: roomStore.toSummary(preRoom),
    });
    // E53.2 — leavers keep their result, greyed.
    raceMachineByRoomId.get(roomId)?.removeParticipant(sessionId);
    // E54.4 — host migration: everyone learns the new host (the fresh
    // summary flips isHost on the promoted client). A running race is
    // untouched — the machine is server-side.
    if (result.newHostSessionId) {
        pushRoomEvent(preRoom, 'host-changed', {
            memberName: sessionStore.getNameForSession(result.newHostSessionId) || 'player',
            summary: roomStore.toSummary(preRoom),
        });
    }
    return result;
}

// E60.4 — rooms follow presence. A member whose session has had no live
// socket for the grace period leaves, exactly as if they had left by
// hand: a closed tab frees its seat, a host who is gone hands over, an
// abandoned room closes (also one restored from disk after a restart).
const PRESENCE_GRACE_MS = Number(process.env.SWAYTRACE_PRESENCE_GRACE_MS) || 45_000;
const PRESENCE_SWEEP_MS = Number(process.env.SWAYTRACE_PRESENCE_SWEEP_MS) || 5_000;
const presence = new PresenceTracker(PRESENCE_GRACE_MS);

setInterval(() => {
    const rooms = roomStore.all();
    const members: string[] = [];
    for (const room of rooms) members.push(...room.participants);
    const gone = presence.sweep(Date.now(), members,
        (sid) => wsBySessionId.get(sid)?.readyState === WS.OPEN);
    for (const sid of gone) {
        for (const room of rooms) {
            if (room.participants.has(sid)) leaveRoomAndNotify(room.id, sid);
        }
    }
    // E60.5 — pickups and queues of rooms and sessions that are gone.
    roomChannels.prune((key) => roomStore.get(key) !== null || wsBySessionId.has(key));
}, PRESENCE_SWEEP_MS);

// Race tick: fire phase transitions at deadlines. 250 ms granularity is
// fine — clients render countdowns from the ABSOLUTE deadline; the tick
// only flips phases and cleans up machines of deleted rooms.
setInterval(() => {
    for (const [roomId, machine] of raceMachineByRoomId) {
        const room = roomStore.get(roomId);
        if (!room) {
            raceMachineByRoomId.delete(roomId);
            continue;
        }
        if (machine.tick(Math.floor(perfHooks.now()))) {
            pushRaceEvent(roomId);
        }
    }
}, 250);

// --- E58.2 — casual-abuse hardening ------------------------------------
// Budgets sit far above legit gameplay (~30 msg/s per client, 1 page +
// maybe a couple of tabs per IP) so hardening can never touch real play.
const WS_MAX_FRAME_BYTES = 32 * 1024;      // real PlayerStates are < 2 KB
// Overridable for load tests (all bots share one IP) and NAT-heavy
// venues (a LAN party behind one router).
const WS_CONNECTIONS_PER_IP = Number(process.env.SWAYTRACE_WS_PER_IP) || 8;
const wsMsgLimiter = new RateLimiter(180, 90);      // per-connection: 90 msg/s sustained, 2 s burst
const restLimiter = new RateLimiter(300, 5);        // per-IP, unauthenticated GET/POST: 5 req/s sustained
const roomCreateLimiter = new RateLimiter(10, 10 / 60); // per-IP: 10 rooms/min
const wsCountByIp = new Map<string, number>();
let wsConnSeq = 0;
const hardeningStats = { droppedMsgs: 0, oversizedFrames: 0, rejectedConns: 0, limitedRest: 0, rejectedLaps: 0 };

function clientIp(req: any): string {
    // Behind nginx (P093) the client is the LAST X-Forwarded-For entry;
    // E60.1 — only believed when the direct peer is the local proxy.
    return resolveClientIp(req.socket?.remoteAddress, req.headers?.['x-forwarded-for']);
}

/** Express middleware factory: 429 with a reason when over budget. */
function restRateLimit(limiter: InstanceType<typeof RateLimiter>, label: string) {
    return (req: any, res: any, next: any) => {
        if (limiter.allow(`${label}:${clientIp(req)}`, Date.now())) return next();
        hardeningStats.limitedRest++;
        res.status(429).json({ error: 'rate-limited', reason: 'too many requests — slow down' });
    };
}

// Modest per-IP budgets on the unauthenticated surface. /debug-log and
// static assets are exempt (P090 already caps debug-log payloads).
app.use(['/rooms', '/leaderboard', '/session', '/tracks', '/auth'], restRateLimit(restLimiter, 'rest'));
app.post('/rooms', restRateLimit(roomCreateLimiter, 'mkroom'));

wss.on('connection', (ws, req) => {
    // E60.3 — a socket is one session: the id and the key issued for it
    // (E60.2) come with the connect URL. Anything else is turned away
    // (1008 = policy violation) before it can send or receive a frame.
    let session = '';
    try {
        const url = new URL(req.url ?? '', 'http://localhost');
        const sid = url.searchParams.get('session') ?? '';
        if (SESSION_ID_PATTERN.test(sid) && sessionStore.verifyKey(sid, url.searchParams.get('key'))) {
            session = sid;
        }
    } catch { /* malformed URL — refused below */ }
    if (!session) {
        hardeningStats.rejectedConns++;
        ws.close(1008, 'session key required');
        return;
    }

    // E58.2 — per-IP connection cap (1013 = "try again later").
    const ip = clientIp(req);
    const ipCount = (wsCountByIp.get(ip) ?? 0) + 1;
    if (ipCount > WS_CONNECTIONS_PER_IP) {
        hardeningStats.rejectedConns++;
        ws.close(1013, 'too many connections from this address');
        return;
    }
    wsCountByIp.set(ip, ipCount);
    const connKey = `ws${wsConnSeq++}`;

    const iv = setInterval(() => { if (ws.readyState === WS.OPEN) ws.ping(); }, 30000);
    seqMap.set(ws, 0);

    // E52.3 — room pushes find this socket by its session. Until its
    // first frame says otherwise the socket is in its private session.
    wsBySessionId.set(session, ws);
    roomIdByWs.set(ws, session);

    ws.on('close', () => {
        clearInterval(iv);
        seqMap.delete(ws);
        roomIdByWs.delete(ws);
        // E58.2 — release the per-IP slot.
        const n = (wsCountByIp.get(ip) ?? 1) - 1;
        if (n <= 0) wsCountByIp.delete(ip); else wsCountByIp.set(ip, n);
        // Only unmap if this socket is still the current one for the id
        // (a reconnect may have registered a fresh socket already).
        if (wsBySessionId.get(session) === ws) {
            wsBySessionId.delete(session);
        }
    });

    ws.on('message', (data) => {
        // E58.2 — frame-size cap + per-connection message budget. Both
        // sit far above real gameplay; excess is dropped silently (the
        // client's next frame supersedes it anyway).
        const size = typeof data?.byteLength === 'number' ? data.byteLength : (data?.length ?? 0);
        if (size > WS_MAX_FRAME_BYTES) {
            hardeningStats.oversizedFrames++;
            return;
        }
        if (!wsMsgLimiter.allow(connKey, Date.now())) {
            hardeningStats.droppedMsgs++;
            return;
        }
        if (!PlayerState) {
            logErrorLimited('ws-not-ready', 'PlayerState not loaded yet');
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
            // E60.3 — the sender is the socket's session, whatever the frame says.
            playerState.id = session;

            // E60.3 — the frame asks for a room; it gets it only when this
            // session is a member. Otherwise it stays in the private session.
            const senderRoomId = resolveFrameRoom(session, playerState.roomId,
                (roomId, sid) => roomStore.get(roomId)?.participants.has(sid) === true);
            roomIdByWs.set(ws, senderRoomId);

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
            const channel = roomChannels.get(senderRoomId);
            if (pickupId) {
                // Picker reported the orb's world XY + velocity; the burst
                // is queued with momentum so every client in the room
                // renders it traveling in the picker's direction.
                roomChannels.pickup(senderRoomId, pickupId,
                    { x: pickupX, y: pickupY, vx: pickupVx, vy: pickupVy });
            }

            // E29.3 — drain incoming lap finishes (stamp the server
            // timestamp) into the pending broadcast queue. Clients on
            // the same trackId filter on their end before showing toasts.
            const incomingLaps = Array.isArray(playerState.lapFinishes) ? playerState.lapFinishes : [];
            if (incomingLaps.length > 0) {
                // E60.5 — the name is the one the server knows for this session.
                const lapName = sessionStore.getNameForSession(session)
                    || String(incomingLaps[0]?.playerName ?? '').slice(0, 40);
                for (const lf of incomingLaps) {
                    const lapTrackId = String(lf.trackId ?? '').slice(0, 80);
                    const lapMs = Number(lf.lapMs ?? 0);
                    // E60.5 — a lap faster than the track allows is not
                    // announced and not counted.
                    if (!lapBounds.believable(lapTrackId, lapMs)) {
                        hardeningStats.rejectedLaps++;
                        continue;
                    }
                    channel.lapFinishes.push({
                        playerId: session,
                        playerName: lapName,
                        trackId: lapTrackId,
                        lapMs,
                        lapNumber: Number(lf.lapNumber ?? 0),
                        finishServerMs: Date.now(),
                    });
                    // E53.2 — route the finish into the sender's room
                    // race (if one is running and the lap is on the
                    // room's current track). Machine clock = perf clock.
                    const machine = raceMachineByRoomId.get(senderRoomId);
                    const raceRoom = roomStore.get(senderRoomId);
                    if (machine && raceRoom
                        && lapTrackId === raceRoom.currentTrackId) {
                        // E58.1 — tick first: the 250 ms tick interval
                        // must not reject a lap that lands right at a
                        // phase boundary (countdown→racing, racing→results).
                        machine.tick(Math.floor(perfHooks.now()));
                        const accepted = machine.recordLapFinish({
                            playerId: session,
                            playerName: lapName,
                            carType: String(playerState.carType ?? ''),
                            lapMs,
                            finishServerMs: Math.floor(perfHooks.now()),
                        });
                        if (accepted) pushRaceEvent(senderRoomId);
                    }
                }
            }
            // Strip the inbound queue so we don't echo the sender's
            // unstamped copy back to themselves alongside the stamped
            // re-broadcast.
            playerState.lapFinishes = [];

            // E21.5 / E29.3 — attach the room's pickups and whatever is
            // queued for it (bursts, lap finishes) to this outgoing frame.
            const queued = roomChannels.drain(senderRoomId);
            playerState.collectibles = channel.collectibles.map((c) => ({ id: c.id, seed: c.seed }));
            playerState.collectibleBursts = queued.bursts;
            playerState.lapFinishes = queued.lapFinishes;

            const stampedMessage = PlayerState.create(playerState);
            const stampedBuffer = PlayerState.encode(stampedMessage).finish();

            // E60.3 — deliver to the sender (its echo drives time sync) and,
            // in a real room, to the members whose own socket is in that
            // room right now. A private session reaches nobody else.
            if (ws.readyState === WS.OPEN) ws.send(stampedBuffer);
            const room = senderRoomId === session ? undefined : roomStore.get(senderRoomId);
            if (room) {
                for (const memberSid of room.participants) {
                    if (memberSid === session) continue;
                    const memberWs = wsBySessionId.get(memberSid);
                    if (!memberWs || memberWs === ws || memberWs.readyState !== WS.OPEN) continue;
                    if (roomIdByWs.get(memberWs) !== senderRoomId) continue;
                    memberWs.send(stampedBuffer);
                }
            }
        } catch (error) {
            logErrorLimited('ws-message', 'Error processing message:', error);
        }
    });

    ws.on('error', (error) => {
        logErrorLimited('ws-error', 'WebSocket error:', error);
    });
});

// --- Track sharing (E05) ---

// P094 — env-overridable so jest+supertest tests can boot the server
// pointed at a tmp dir without polluting the user's ~/.swaytrace.
const SWAYTRACE_DATA_DIR = process.env.SWAYTRACE_DATA_DIR || path.join(os.homedir(), '.swaytrace');
const TRACKS_DIR = path.join(SWAYTRACE_DATA_DIR, 'tracks');
fs.mkdirSync(TRACKS_DIR, { recursive: true });

const SHARED_ID_PATTERN = /^[a-z0-9]{8,32}$/;
const MAX_LIST_RESULTS = 50;

function generateTrackId(): string {
    return Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-4);
}

function validateBundle(bundle: any): { ok: true } | { ok: false; reason: string } {
    if (!bundle || typeof bundle !== 'object') return { ok: false, reason: 'bundle missing' };
    if (typeof bundle.version !== 'number') return { ok: false, reason: 'bundle.version must be a number' };
    if (typeof bundle.name !== 'string' || bundle.name.length === 0 || bundle.name.length > 80) {
        return { ok: false, reason: 'bundle.name length must be 1..80' };
    }
    if (typeof bundle.mapSize !== 'object' || bundle.mapSize === null
        || typeof bundle.mapSize.width !== 'number' || typeof bundle.mapSize.height !== 'number'
        || !Number.isFinite(bundle.mapSize.width) || !Number.isFinite(bundle.mapSize.height)) {
        return { ok: false, reason: 'bundle.mapSize must have finite width/height' };
    }
    if (!Array.isArray(bundle.centerPath)) return { ok: false, reason: 'bundle.centerPath must be array' };
    if (bundle.centerPath.length > BUNDLE_LIMITS.centerPath) {
        return { ok: false, reason: `bundle.centerPath length > ${BUNDLE_LIMITS.centerPath}` };
    }
    if (typeof bundle.defaultWidth !== 'number') return { ok: false, reason: 'bundle.defaultWidth must be number' };
    if (!Array.isArray(bundle.widthProfile)) return { ok: false, reason: 'bundle.widthProfile must be array' };
    if (bundle.widthProfile.length > BUNDLE_LIMITS.widthProfile) {
        return { ok: false, reason: `bundle.widthProfile length > ${BUNDLE_LIMITS.widthProfile}` };
    }
    if (typeof bundle.resampleN !== 'number') return { ok: false, reason: 'bundle.resampleN must be number' };
    if (typeof bundle.derived !== 'object') return { ok: false, reason: 'bundle.derived must be object' };
    if (Array.isArray(bundle.terrainFeatures) && bundle.terrainFeatures.length > BUNDLE_LIMITS.terrainFeatures) {
        return { ok: false, reason: `bundle.terrainFeatures length > ${BUNDLE_LIMITS.terrainFeatures}` };
    }
    if (Array.isArray(bundle.regions) && bundle.regions.length > BUNDLE_LIMITS.regions) {
        return { ok: false, reason: `bundle.regions length > ${BUNDLE_LIMITS.regions}` };
    }
    if (Array.isArray(bundle.seamOverrides) && bundle.seamOverrides.length > BUNDLE_LIMITS.seamOverrides) {
        return { ok: false, reason: `bundle.seamOverrides length > ${BUNDLE_LIMITS.seamOverrides}` };
    }
    return { ok: true };
}

function trackPath(id: string): string | null {
    if (!SHARED_ID_PATTERN.test(id)) {
        return null;
    }
    return path.join(TRACKS_DIR, `${id}.json`);
}

// E56.2 — upload quota: 2 NEW tracks per rolling 24 h per account.
// Re-publishing your own existing track is exempt (iterating on a
// track shouldn't burn quota) but resets it to pending review.
const UPLOADS_PER_DAY = 2;
const UPLOAD_WINDOW_MS = 24 * 60 * 60 * 1000;

function readTrackFile(id: string): any | null {
    const p = trackPath(id);
    if (!p || !fs.existsSync(p)) return null;
    try {
        return JSON.parse(fs.readFileSync(p, 'utf8'));
    } catch {
        return null;
    }
}

// E60.5 — shortest believable lap per shared track (floor for the rest).
const lapBounds = new LapBounds(readTrackFile, BEST_LAP_LIMITS.minMs, BEST_LAP_LIMITS.maxMs);

app.post('/tracks', (req: any, res: any) => {
    // E56.2 — uploads are account-gated (anonymous play is untouched).
    const account = resolveAccount(req);
    if (!account) {
        return res.status(401).json({ error: 'auth-required', reason: 'sign in (Discord/GitHub) to upload tracks' });
    }

    const bundle = req.body;
    const check = validateBundle(bundle);
    if (check.ok !== true) {
        return res.status(400).json({ error: 'invalid track bundle', reason: check.reason });
    }
    // (Size cap: the P090 global 1 MB json parser rejects larger bodies
    // with 413 before this handler runs.)

    // Re-publish of an OWN existing track → update in place.
    const prevId = typeof bundle.previousSharedId === 'string' ? bundle.previousSharedId : '';
    let existing: any = null;
    if (prevId) {
        existing = readTrackFile(prevId);
        if (existing && existing.accountId && existing.accountId !== account.id) {
            return res.status(403).json({ error: 'forbidden', reason: 'that track belongs to another account' });
        }
    }
    const isUpdate = !!(existing && existing.accountId === account.id);

    if (!isUpdate) {
        const since = Date.now() - UPLOAD_WINDOW_MS;
        const used = accountStore.countUploadsSince(account.id, since);
        if (used >= UPLOADS_PER_DAY) {
            const oldest = accountStore.oldestUploadSince(account.id, since);
            const retryMs = oldest !== null ? Math.max(0, oldest + UPLOAD_WINDOW_MS - Date.now()) : UPLOAD_WINDOW_MS;
            const hours = Math.ceil(retryMs / 3_600_000);
            return res.status(429).json({
                error: 'rate-limited',
                reason: `upload limit reached (${UPLOADS_PER_DAY}/day) — try again in ~${hours}h`,
                retryAfterMs: retryMs,
            });
        }
    }

    // E30.1 — optional author attribution (sessions table join).
    let authorSessionId = '';
    if (typeof bundle.authorSessionId === 'string' && SESSION_ID_PATTERN.test(bundle.authorSessionId)) {
        authorSessionId = bundle.authorSessionId;
    }

    const id = isUpdate ? prevId : generateTrackId();
    const now = Date.now();
    const stored = {
        ...bundle,
        previousSharedId: undefined,
        id,
        authorSessionId,
        // E56.2/56.3 — ownership + moderation state. Every (re)upload
        // goes back through review; discovery is gated on 'approved'.
        accountId: account.id,
        authorName: account.displayName,
        status: 'pending',
        rejectReason: undefined,
        createdAt: isUpdate ? (existing.createdAt ?? now) : now,
        updatedAt: now,
    };

    const dest = trackPath(id);
    if (!dest) {
        return res.status(500).json({ error: 'failed to derive storage path' });
    }
    try {
        writeFileAtomic(dest, JSON.stringify(stored));
        lapBounds.invalidate(id); // E60.5 — the centre line may have changed
    } catch (err) {
        logErrorLimited('track-write', 'Failed to store track', id, err);
        return res.status(500).json({ error: 'store failed' });
    }
    if (!isUpdate) accountStore.recordUpload(account.id, id, now);

    res.json({ id, url: `/?track=${id}`, status: 'pending' });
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

app.get('/tracks', (req: any, res: any) => {
    try {
        const entries = fs.readdirSync(TRACKS_DIR)
            .filter((f: string) => f.endsWith('.json'));

        // E56.3 — visibility: the community list shows APPROVED tracks
        // only. Tracks with no status predate moderation and are
        // grandfathered as approved. `?mine=1` (authed) lists the
        // caller's own tracks in every status, with badges.
        const mine = req.query?.mine === '1';
        const account = mine ? resolveAccount(req) : null;
        if (mine && !account) {
            return res.status(401).json({ error: 'auth-required', reason: 'sign in to list your tracks' });
        }

        // E30.1 — join author sessionId → name via the sessions table.
        const nameCache = new Map<string, string>();
        const lookupName = (sid: string): string => {
            if (!sid) return '';
            const cached = nameCache.get(sid);
            if (cached !== undefined) return cached;
            const name = sessionStore.getNameForSession(sid);
            nameCache.set(sid, name);
            return name;
        };

        const items = entries.map((file: string) => {
            try {
                const parsed = JSON.parse(fs.readFileSync(path.join(TRACKS_DIR, file), 'utf8'));
                const status = typeof parsed.status === 'string' ? parsed.status : 'approved';
                if (mine) {
                    if (parsed.accountId !== account!.id) return null;
                } else if (status !== 'approved') {
                    return null;
                }
                const authorSessionId = typeof parsed.authorSessionId === 'string' ? parsed.authorSessionId : '';
                return {
                    id: parsed.id,
                    name: parsed.name,
                    createdAt: parsed.createdAt,
                    authorSessionId,
                    authorName: parsed.authorName || lookupName(authorSessionId),
                    ...(mine ? { status, rejectReason: parsed.rejectReason } : {}),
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

// --- Moderation (E56.3) ---
// Direct ?track= links to pending tracks still work — moderation gates
// DISCOVERY (the community list), not private sharing (documented
// playtest-friendly tradeoff).

function requireAdmin(req: any, res: any): import('./src/server/accountStore').AccountRow | null {
    const account = resolveAccount(req);
    if (!account) {
        res.status(401).json({ error: 'auth-required' });
        return null;
    }
    if (!isAdminAccount(account)) {
        res.status(403).json({ error: 'forbidden', reason: 'admin only' });
        return null;
    }
    return account;
}

function setTrackStatus(id: string, status: string, rejectReason?: string): any | null {
    const track = readTrackFile(id);
    if (!track) return null;
    track.status = status;
    track.rejectReason = rejectReason;
    track.moderatedAt = Date.now();
    const dest = trackPath(id);
    if (!dest) return null;
    writeFileAtomic(dest, JSON.stringify(track));
    return track;
}

// Any signed-in player can report an approved track; 3 distinct
// reporters quarantine it back to pending (top of the admin queue).
const REPORT_QUARANTINE_THRESHOLD = 3;

app.post('/tracks/:id/report', (req: any, res: any) => {
    const account = resolveAccount(req);
    if (!account) return res.status(401).json({ error: 'auth-required', reason: 'sign in to report tracks' });
    const track = readTrackFile(req.params.id);
    if (!track) return res.status(404).json({ error: 'not found' });
    if (track.accountId === account.id) {
        return res.status(400).json({ error: 'invalid', reason: "you can't report your own track" });
    }
    // S63.9 — a repeat report by the same account does not count again; say so.
    const before = accountStore.reportCount(req.params.id);
    const count = accountStore.addReport(req.params.id, account.id, Date.now());
    const alreadyReported = count === before;
    const status = typeof track.status === 'string' ? track.status : 'approved';
    let quarantined = false;
    if (count >= REPORT_QUARANTINE_THRESHOLD && status === 'approved') {
        setTrackStatus(req.params.id, 'pending');
        quarantined = true;
    }
    res.json({ ok: true, reports: count, alreadyReported, quarantined });
});

app.get('/admin/tracks', (req: any, res: any) => {
    if (!requireAdmin(req, res)) return;
    try {
        const entries = fs.readdirSync(TRACKS_DIR).filter((f: string) => f.endsWith('.json'));
        const items = entries.map((file: string) => {
            try {
                const parsed = JSON.parse(fs.readFileSync(path.join(TRACKS_DIR, file), 'utf8'));
                const status = typeof parsed.status === 'string' ? parsed.status : 'approved';
                return {
                    id: parsed.id,
                    name: parsed.name,
                    status,
                    rejectReason: parsed.rejectReason,
                    accountId: parsed.accountId ?? '',
                    authorName: parsed.authorName ?? '',
                    createdAt: parsed.createdAt,
                    updatedAt: parsed.updatedAt,
                    reports: accountStore.reportCount(parsed.id),
                    sizeBytes: fs.statSync(path.join(TRACKS_DIR, file)).size,
                };
            } catch {
                return null;
            }
        }).filter((x: any) => x !== null);
        // Pending first (reported ones on top), then rejected, then approved.
        const rank: Record<string, number> = { pending: 0, rejected: 1, approved: 2 };
        items.sort((a: any, b: any) =>
            (rank[a.status] ?? 3) - (rank[b.status] ?? 3)
            || b.reports - a.reports
            || (b.updatedAt || 0) - (a.updatedAt || 0));
        res.json({ tracks: items });
    } catch (err) {
        console.error('admin list failed', err);
        res.status(500).json({ error: 'list failed' });
    }
});

app.post('/admin/tracks/:id/approve', (req: any, res: any) => {
    if (!requireAdmin(req, res)) return;
    const track = setTrackStatus(req.params.id, 'approved');
    if (!track) return res.status(404).json({ error: 'not found' });
    res.json({ ok: true });
});

app.post('/admin/tracks/:id/reject', (req: any, res: any) => {
    if (!requireAdmin(req, res)) return;
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.slice(0, 200) : '';
    const track = setTrackStatus(req.params.id, 'rejected', reason || 'rejected by moderator');
    if (!track) return res.status(404).json({ error: 'not found' });
    res.json({ ok: true });
});

app.post('/admin/accounts/:accountId/ban', (req: any, res: any) => {
    if (!requireAdmin(req, res)) return;
    const ok = accountStore.ban(req.params.accountId, Date.now());
    if (!ok) return res.status(404).json({ error: 'not found' });
    res.json({ ok: true });
});

// E56.3 — minimal self-contained admin page (no game-bundle coupling).
// Auth: the login cookie (same-origin) or a bearer token pasted once
// (kept in sessionStorage).
app.get('/admin', (_req: any, res: any) => {
    res.type('html').send(`<!doctype html><meta charset="utf-8"><title>SwayTrace moderation</title>
<style>
 body{font:14px monospace;background:#111;color:#ddd;max-width:900px;margin:24px auto;padding:0 12px}
 table{border-collapse:collapse;width:100%} td,th{border-bottom:1px solid #333;padding:6px;text-align:left}
 button{font:inherit;margin-right:6px;cursor:pointer} .pending{color:#fd6} .rejected{color:#f66} .approved{color:#6f6}
</style>
<h2>SwayTrace moderation queue</h2><div id="status">loading…</div><table id="tbl"></table>
<script>
const token = sessionStorage.getItem('admintoken') || '';
const H = token ? {authorization:'Bearer '+token} : {};
async function load(){
  const res = await fetch('/admin/tracks',{headers:H});
  if(res.status===401||res.status===403){
    const t = prompt('Admin bearer token (from ?authToken after login):');
    if(t){sessionStorage.setItem('admintoken',t);location.reload();}
    document.getElementById('status').textContent='not authorized';return;
  }
  const body = await res.json();
  document.getElementById('status').textContent = body.tracks.length+' tracks';
  // E58 — escape user-controlled fields (track name, OAuth displayName)
  // before injecting into innerHTML: a track named
  // "<img src=x onerror=...>" would otherwise run script in the
  // moderator's browser (stored XSS on the admin surface).
  const esc = (s)=>String(s==null?'':s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const rows = body.tracks.map(t=>'<tr><td class="'+t.status+'">'+t.status+(t.reports?' ⚑'+t.reports:'')+'</td>'
    +'<td>'+esc(t.name)+'</td><td>'+esc(t.authorName||'anon')+'</td><td>'+Math.round(t.sizeBytes/1024)+'k</td>'
    +'<td><a href="/?track='+t.id+'" target="_blank">view</a></td>'
    +'<td><button onclick="act(\\''+t.id+'\\',\\'approve\\')">approve</button>'
    +'<button onclick="act(\\''+t.id+'\\',\\'reject\\')">reject</button>'
    +(t.accountId?'<button onclick="ban(\\''+t.accountId+'\\')">ban author</button>':'')+'</td></tr>');
  document.getElementById('tbl').innerHTML='<tr><th>status</th><th>name</th><th>author</th><th>size</th><th></th><th></th></tr>'+rows.join('');
}
async function act(id,what){
  const reason = what==='reject' ? (prompt('Reject reason:')||'') : '';
  await fetch('/admin/tracks/'+id+'/'+what,{method:'POST',headers:{...H,'content-type':'application/json'},body:JSON.stringify({reason})});
  load();
}
async function ban(accountId){
  if(!confirm('Ban this account? Their logins are blocked.'))return;
  await fetch('/admin/accounts/'+accountId+'/ban',{method:'POST',headers:H});
  load();
}
load();
</script>`);
});

// --- Sessions (E28) ---
// Per-tab session identity (client lives in sessionStorage). Stores
// last-pose, carType, trackId, and per-track best laps + ghost frames
// so a tab reload re-enters the same state.

const SESSION_ID_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;
// P094 — same SWAYTRACE_DATA_DIR knob so tests can use a tmp sqlite.
fs.mkdirSync(SWAYTRACE_DATA_DIR, { recursive: true });
const sessionStore = new SessionStore(path.join(SWAYTRACE_DATA_DIR, 'sessions.db'));
// E31.1 — multiplayer room registry. Lazy host-name lookup via the
// sessions table so leaderboards / room lists show display names.
// E54.2 — sqlite-backed: rooms survive restarts; members re-attach via
// the E52.2 reconnect path.
const roomStore = new RoomStore(
    (sid) => sessionStore.getNameForSession(sid),
    new RoomPersistence(path.join(SWAYTRACE_DATA_DIR, 'rooms.db')),
);

// E60.2 — the session id is public (it is in every position frame, the
// rooms list and the leaderboard); what proves ownership is the key the
// server issued for it. `x-session-key` header, or `sessionKey` in the
// body for the unload beacon, which cannot set headers.
function sessionKeyOf(req: Request): unknown {
    const header = req.headers?.['x-session-key'];
    if (typeof header === 'string' && header.length > 0) return header;
    return req.body?.sessionKey;
}

/** True when the caller holds the key for `id`; otherwise answers 400/401 and returns false. */
function requireSession(req: Request, res: Response, id: unknown): id is string {
    if (typeof id !== 'string' || !SESSION_ID_PATTERN.test(id)) {
        res.status(400).json({ error: 'invalid session id' });
        return false;
    }
    if (!sessionStore.verifyKey(id, sessionKeyOf(req))) {
        res.status(401).json({ error: 'session-key-required', reason: 'missing or wrong session key' });
        return false;
    }
    return true;
}

app.post('/session/:id/claim', (req: Request, res: Response) => {
    const id = req.params.id;
    if (!SESSION_ID_PATTERN.test(id)) {
        return res.status(400).json({ error: 'invalid session id' });
    }
    if (sessionStore.verifyKey(id, sessionKeyOf(req))) {
        return res.json({ ok: true });
    }
    const key = sessionStore.claimKey(id, Date.now());
    if (!key) {
        return res.status(409).json({ error: 'already-claimed', reason: 'this session id belongs to someone else' });
    }
    res.json({ ok: true, key });
});

app.get('/session/:id', (req: Request, res: Response) => {
    const id = req.params.id;
    if (!requireSession(req, res, id)) return;
    const snap = sessionStore.getSnapshot(id);
    // A claimed id with nothing saved yet reads as "not found", as before keys existed.
    const empty = !snap || (snap.trackId === null && snap.carType === null && snap.name === null
        && snap.lastPose === null && snap.bestLaps.length === 0);
    if (empty) return res.status(404).json({ error: 'not found' });
    res.json(snap);
});

app.post('/session/:id', (req: any, res: any) => {
    const id = req.params.id;
    if (!requireSession(req, res, id)) return;
    const body = req.body ?? {};
    const patch: any = {};
    if (typeof body.trackId === 'string' && body.trackId.length <= 80) patch.trackId = body.trackId;
    if (typeof body.carType === 'string' && body.carType.length <= 40) patch.carType = body.carType;
    if (typeof body.name === 'string' && body.name.length <= 80) patch.name = body.name;
    if (body.lastPose !== undefined && body.lastPose !== null) {
        // P090 — when a lastPose is present we reject loudly on invalid
        // inputs (NaN/Infinity, wrong types, out-of-map values) so the
        // client knows its save was dropped. Older "silently ignore"
        // behaviour hid client bugs and let bad values bypass the
        // sanity bounds.
        const lp = body.lastPose;
        const ok = typeof lp === 'object'
            && typeof lp.x === 'number' && Number.isFinite(lp.x)
            && typeof lp.y === 'number' && Number.isFinite(lp.y)
            && typeof lp.angle === 'number' && Number.isFinite(lp.angle)
            && typeof lp.layer === 'number' && Number.isFinite(lp.layer);
        if (!ok) {
            return res.status(400).json({ error: 'lastPose must have finite x/y/angle/layer numbers' });
        }
        if (Math.abs(lp.x) > POSE_BOUND
            || Math.abs(lp.y) > POSE_BOUND
            || Math.abs(lp.layer) > 1000) {
            return res.status(400).json({ error: 'lastPose out of bounds' });
        }
        patch.lastPose = { x: lp.x, y: lp.y, angle: lp.angle, layer: lp.layer };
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
    // E55.2 — optional per-car filter (?car=<carType>).
    const carRaw = req.query?.car;
    const car = typeof carRaw === 'string' && carRaw.length > 0 && carRaw.length <= 40 ? carRaw : undefined;
    const top = sessionStore.topLapsForTrack(trackId, Number.isFinite(limit) ? limit : 10, car);
    res.json({ trackId, entries: top });
});

app.post('/session/:id/best-lap', (req: any, res: any) => {
    const id = req.params.id;
    if (!requireSession(req, res, id)) return;
    const body = req.body ?? {};
    if (typeof body.trackId !== 'string' || body.trackId.length === 0 || body.trackId.length > 80
        || typeof body.bestMs !== 'number'
        || !Array.isArray(body.pathDownsampled) || !Array.isArray(body.ghostFrames)) {
        return res.status(400).json({ error: 'invalid best-lap payload' });
    }
    // P090 — sanity caps on the heavy fields.
    // E60.5 — the lower end is per track: no lap is faster than its centre line allows.
    const minMs = lapBounds.minLapMs(body.trackId);
    if (!Number.isFinite(body.bestMs) || body.bestMs < minMs || body.bestMs > BEST_LAP_LIMITS.maxMs) {
        return res.status(400).json({ error: `bestMs must be in [${minMs}, ${BEST_LAP_LIMITS.maxMs}]` });
    }
    if (body.pathDownsampled.length > BEST_LAP_LIMITS.pathDownsampled) {
        return res.status(413).json({ error: `pathDownsampled length > ${BEST_LAP_LIMITS.pathDownsampled}` });
    }
    if (body.ghostFrames.length > BEST_LAP_LIMITS.ghostFrames) {
        return res.status(413).json({ error: `ghostFrames length > ${BEST_LAP_LIMITS.ghostFrames}` });
    }
    const accepted = sessionStore.upsertBestLap(id, {
        trackId: body.trackId,
        bestMs: body.bestMs,
        pathDownsampled: body.pathDownsampled,
        ghostFrames: body.ghostFrames,
        // E55.2 — record the car the lap was driven with.
        carType: typeof body.carType === 'string' && body.carType.length <= 40 ? body.carType : undefined,
    }, Date.now());
    res.json({ ok: true, accepted });
});

// --- Rooms (E31) ---
// Multiplayer rooms for host/join/browse. In-memory; lost on restart
// (acknowledged). All endpoints share the global 1 MB body cap (P090).

app.post('/rooms', (req: any, res: any) => {
    const body = req.body ?? {};
    if (!requireSession(req, res, body.hostSessionId)) return;
    const result = roomStore.create({
        name: body.name,
        hostSessionId: body.hostSessionId,
        currentTrackId: body.currentTrackId,
        isPublic: body.isPublic,
    });
    if (result.ok !== true) {
        const status = result.code === 'capacity' ? 503 : 400;
        return res.status(status).json({ error: result.code, reason: result.reason });
    }
    res.json({ id: result.room.id });
});

// E54.3 — resolve a display name for the room's track: shared tracks
// live on disk here, so join "shared_<id>" → bundle.name. Small LRU-ish
// cache; the list endpoint is polled while the browser tab is open.
const trackNameCache = new Map<string, string>();
function trackNameForId(trackId: string): string {
    if (!trackId) return '';
    const cached = trackNameCache.get(trackId);
    if (cached !== undefined) return cached;
    let name = trackId;
    const rawId = trackId.startsWith('shared_') ? trackId.slice('shared_'.length) : trackId;
    const filePath = trackPath(rawId);
    if (filePath && fs.existsSync(filePath)) {
        try {
            const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
            if (typeof parsed.name === 'string' && parsed.name) name = parsed.name;
        } catch { /* fall back to the id */ }
    }
    if (trackNameCache.size > 200) trackNameCache.clear();
    trackNameCache.set(trackId, name);
    return name;
}

function raceStatusForRoom(roomId: string): { phase: string; msRemaining: number } {
    const machine = raceMachineByRoomId.get(roomId);
    if (!machine) return { phase: 'lobby', msRemaining: 0 };
    const snap = machine.snapshot();
    return {
        phase: snap.phase,
        msRemaining: snap.phaseEndsAtMs !== null
            ? Math.max(0, snap.phaseEndsAtMs - Math.floor(perfHooks.now()))
            : 0,
    };
}

app.get('/rooms', (_req: any, res: any) => {
    // E54.3 — browser-ready rows: track display name + live race status.
    const rooms = roomStore.listPublic().map((r) => ({
        ...r,
        trackName: trackNameForId(r.currentTrackId),
        raceStatus: raceStatusForRoom(r.id),
    }));
    res.json({ rooms });
});

app.get('/rooms/:id', (req: any, res: any) => {
    const room = roomStore.get(req.params.id);
    if (!room) return res.status(404).json({ error: 'not-found' });
    res.json(roomStore.toSummary(room));
});

app.post('/rooms/:id/join', (req: any, res: any) => {
    const body = req.body ?? {};
    if (!requireSession(req, res, body.sessionId)) return;
    const result = roomStore.join(req.params.id, body.sessionId);
    if (result.ok !== true) {
        const status = result.code === 'not-found' ? 404
            : result.code === 'capacity' ? 503 : 400;
        return res.status(status).json({ error: result.code, reason: result.reason });
    }
    // E52.3 — announce the join to everyone in the room (incl. the
    // joiner — confirms their own arrival + fresh participant count).
    pushRoomEvent(result.room, 'member-joined', {
        memberName: sessionStore.getNameForSession(body.sessionId) || 'player',
        summary: roomStore.toSummary(result.room),
    });
    // E53.2 — mid-race joiners race immediately; also brings the joiner
    // up to speed on the current phase (push goes to the whole room).
    const joinMachine = raceMachineByRoomId.get(req.params.id);
    if (joinMachine) {
        joinMachine.addParticipant({
            id: body.sessionId,
            name: sessionStore.getNameForSession(body.sessionId) || 'player',
        });
        pushRaceEvent(req.params.id);
    }
    res.json({ ok: true });
});

app.post('/rooms/:id/leave', (req: any, res: any) => {
    const body = req.body ?? {};
    if (!requireSession(req, res, body.sessionId)) return;
    const result = leaveRoomAndNotify(req.params.id, body.sessionId);
    if (result.ok !== true) {
        const status = result.code === 'not-found' ? 404 : 400;
        return res.status(status).json({ error: result.code, reason: result.reason });
    }
    res.json({ ok: true, deleted: result.deleted });
});

// E54.1 — host-only room settings. Every present field validated by
// the store; first violation rejects with a UI-surfaceable reason.
app.post('/rooms/:id/settings', (req: any, res: any) => {
    const body = req.body ?? {};
    if (!requireSession(req, res, body.sessionId)) return;
    const result = roomStore.updateSettings(req.params.id, body.sessionId, {
        name: body.name,
        isPublic: body.isPublic,
        raceDurationMs: body.raceDurationMs,
        carPolicy: body.carPolicy,
        maxPlayers: body.maxPlayers,
    });
    if (result.ok !== true) {
        const status = result.code === 'not-found' ? 404
            : result.code === 'forbidden' ? 403 : 400;
        return res.status(status).json({ error: result.code, reason: result.reason });
    }
    pushRoomEvent(result.room, 'settings-changed', {
        summary: roomStore.toSummary(result.room),
    });
    res.json({ ok: true });
});

// --- Races (E53) ---
// Host-only start/abort; state flows to members as race-event pushes.

app.post('/rooms/:id/race/start', (req: any, res: any) => {
    const body = req.body ?? {};
    if (!requireSession(req, res, body.sessionId)) return;
    const room = roomStore.get(req.params.id);
    if (!room) return res.status(404).json({ error: 'not-found' });
    if (room.hostSessionId !== body.sessionId) {
        return res.status(403).json({ error: 'forbidden', reason: 'only the host can start a race' });
    }
    let machine = raceMachineByRoomId.get(req.params.id);
    const existingPhase = machine?.snapshot().phase ?? 'lobby';
    if (existingPhase !== 'lobby') {
        return res.status(409).json({ error: 'race-active', reason: `race already ${existingPhase}` });
    }
    // E54.1 — the room's settings drive the duration; an explicit
    // body.durationMs (probes, quick races) overrides.
    machine = new RaceMachine({
        durationMs: Number(body.durationMs) || room.settings.raceDurationMs,
    });
    raceMachineByRoomId.set(req.params.id, machine);
    const participants = Array.from(room.participants).map((sid: string) => ({
        id: sid,
        name: sessionStore.getNameForSession(sid) || 'player',
    }));
    machine.startRace(Math.floor(perfHooks.now()), participants);
    pushRaceEvent(req.params.id);
    res.json({ ok: true });
});

app.post('/rooms/:id/race/abort', (req: any, res: any) => {
    const body = req.body ?? {};
    if (!requireSession(req, res, body.sessionId)) return;
    const room = roomStore.get(req.params.id);
    if (!room) return res.status(404).json({ error: 'not-found' });
    if (room.hostSessionId !== body.sessionId) {
        return res.status(403).json({ error: 'forbidden', reason: 'only the host can abort a race' });
    }
    const machine = raceMachineByRoomId.get(req.params.id);
    if (machine) {
        machine.abortRace();
        pushRaceEvent(req.params.id);
    }
    res.json({ ok: true });
});

app.get('/rooms/:id/race', (req: any, res: any) => {
    const machine = raceMachineByRoomId.get(req.params.id);
    if (!machine) return res.json({ race: null });
    res.json({ race: machine.snapshot(), serverNowMs: Math.floor(perfHooks.now()) });
});

app.post('/rooms/:id/track', (req: any, res: any) => {
    const body = req.body ?? {};
    if (!requireSession(req, res, body.sessionId)) return;
    const result = roomStore.setTrack(req.params.id, body.sessionId, body.trackId);
    if (result.ok !== true) {
        const status = result.code === 'not-found' ? 404
            : result.code === 'forbidden' ? 403 : 400;
        return res.status(status).json({ error: result.code, reason: result.reason });
    }
    // E52.3 — joiners follow the host's track within a push, not a poll.
    pushRoomEvent(result.room, 'track-changed', {
        summary: roomStore.toSummary(result.room),
    });
    res.json({ ok: true });
});

// --- Accounts & auth (E56) ---
// Accounts gate UPLOADS only — anonymous play stays first-class. See
// authService.ts for the dual bearer-token + cookie credential design.

const accountStore = new AccountStore(path.join(SWAYTRACE_DATA_DIR, 'accounts.db'));
const IS_PROD = process.env.NODE_ENV === 'production';
const FAKE_AUTH_ENABLED = process.env.DEV_FAKE_AUTH === '1' && !IS_PROD;
// E60.6 — a public server must not run on a made-up secret: refuse to start.
const authSecret = resolveAuthSecret(process.env, () => require('node:crypto').randomBytes(32).toString('hex'));
if (authSecret.ok !== true) {
    console.error(`[auth] refusing to start in production: ${authSecret.reason}. `
        + 'Set SWAYTRACE_AUTH_SECRET to at least 32 random characters (e.g. `openssl rand -hex 32`).');
    process.exit(1);
}
if (authSecret.generated) {
    console.warn('[auth] SWAYTRACE_AUTH_SECRET not set — using a per-boot secret (logins survive only until restart)');
}
const AUTH_SECRET: string = authSecret.secret;
// Admin allowlist: provider user ids (Discord snowflakes; fake names in dev).
const ADMIN_PROVIDER_IDS = (process.env.ADMIN_DISCORD_IDS || '')
    .split(',').map((s: string) => s.trim()).filter(Boolean);

const DISCORD_CFG = process.env.DISCORD_CLIENT_ID && process.env.DISCORD_CLIENT_SECRET ? {
    clientId: process.env.DISCORD_CLIENT_ID,
    clientSecret: process.env.DISCORD_CLIENT_SECRET,
    redirectUri: '',
} : null;
const GITHUB_CFG = process.env.GITHUB_CLIENT_ID && process.env.GITHUB_CLIENT_SECRET ? {
    clientId: process.env.GITHUB_CLIENT_ID,
    clientSecret: process.env.GITHUB_CLIENT_SECRET,
    redirectUri: '',
} : null;

function publicBaseUrl(req: any): string {
    return process.env.SWAYTRACE_PUBLIC_URL || `${req.protocol}://${req.get('host')}`;
}

function resolveAccount(req: any): import('./src/server/accountStore').AccountRow | null {
    const authHeader = req.headers?.authorization;
    let token: string | undefined = typeof authHeader === 'string' && authHeader.startsWith('Bearer ')
        ? authHeader.slice('Bearer '.length)
        : undefined;
    if (!token) token = parseCookies(req.headers?.cookie)[AUTH_COOKIE_NAME];
    if (!token) return null;
    const accountId = verifyToken(token, AUTH_SECRET);
    if (!accountId) return null;
    const acct = accountStore.get(accountId);
    if (!acct || acct.bannedAt) return null;
    return acct;
}

function isAdminAccount(acct: { providerUserId: string }): boolean {
    return ADMIN_PROVIDER_IDS.includes(acct.providerUserId);
}

function setAuthCookie(res: any, token: string): void {
    res.setHeader('Set-Cookie',
        `${AUTH_COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax${IS_PROD ? '; Secure' : ''}; Max-Age=2592000`);
}

// E60.1 — a finished login only ever returns to this server's own
// origin or an allowlisted one (the dev UI on :9000 outside production,
// plus SWAYTRACE_ALLOWED_RETURN_ORIGINS). The token travels with that
// redirect, so an arbitrary `?return=` must not be honoured.
const ALLOWED_RETURN_ORIGINS: string[] = [
    ...parseOriginList(process.env.SWAYTRACE_ALLOWED_RETURN_ORIGINS),
    ...(IS_PROD ? [] : ['http://localhost:9000', 'http://127.0.0.1:9000']),
];
function returnOriginFor(req: Request): string {
    return pickReturnOrigin(req.query?.return, publicBaseUrl(req), ALLOWED_RETURN_ORIGINS);
}

/** Shared post-login: cookie + redirect back to the app with the bearer token. */
function completeLogin(res: any, returnOrigin: string, account: { id: string; bannedAt: number | null }): void {
    if (account.bannedAt) {
        res.redirect(`${returnOrigin}/?authError=banned`);
        return;
    }
    const token = makeToken(account.id, AUTH_SECRET);
    setAuthCookie(res, token);
    res.redirect(`${returnOrigin}/?authToken=${encodeURIComponent(token)}`);
}

app.get('/auth/providers', (_req: any, res: any) => {
    const providers: string[] = [];
    if (DISCORD_CFG) providers.push('discord');
    if (GITHUB_CFG) providers.push('github');
    if (FAKE_AUTH_ENABLED) providers.push('fake');
    res.json({ providers });
});

app.get('/auth/discord', (req: any, res: any) => {
    if (!DISCORD_CFG) return res.status(503).json({ error: 'discord auth not configured' });
    const origin = returnOriginFor(req);
    const state = buildState(origin, AUTH_SECRET);
    res.redirect(buildDiscordAuthUrl(
        { ...DISCORD_CFG, redirectUri: `${publicBaseUrl(req)}/auth/discord/callback` }, state));
});

app.get('/auth/discord/callback', async (req: any, res: any) => {
    if (!DISCORD_CFG) return res.status(503).json({ error: 'discord auth not configured' });
    const state = verifyState(String(req.query?.state ?? ''), AUTH_SECRET);
    if (!state) return res.status(400).json({ error: 'bad state' });
    // E60.1 — the state is signed, but states issued before the return
    // allowlist existed may still be around: re-check the origin.
    const returnOrigin = pickReturnOrigin(state.returnOrigin, publicBaseUrl(req), ALLOWED_RETURN_ORIGINS);
    try {
        const identity = await exchangeDiscordCode(fetch,
            { ...DISCORD_CFG, redirectUri: `${publicBaseUrl(req)}/auth/discord/callback` },
            String(req.query?.code ?? ''));
        if (!identity) return res.redirect(`${returnOrigin}/?authError=exchange-failed`);
        const account = accountStore.upsertOAuthAccount(
            'discord', identity.providerUserId, identity.displayName, identity.avatarUrl, Date.now());
        completeLogin(res, returnOrigin, account);
    } catch (err) {
        logErrorLimited('auth-callback', 'discord login failed', err);
        if (!res.headersSent) res.redirect(`${returnOrigin}/?authError=exchange-failed`);
    }
});

app.get('/auth/github', (req: any, res: any) => {
    if (!GITHUB_CFG) return res.status(503).json({ error: 'github auth not configured' });
    const origin = returnOriginFor(req);
    const state = buildState(origin, AUTH_SECRET);
    res.redirect(buildGithubAuthUrl(
        { ...GITHUB_CFG, redirectUri: `${publicBaseUrl(req)}/auth/github/callback` }, state));
});

app.get('/auth/github/callback', async (req: any, res: any) => {
    if (!GITHUB_CFG) return res.status(503).json({ error: 'github auth not configured' });
    const state = verifyState(String(req.query?.state ?? ''), AUTH_SECRET);
    if (!state) return res.status(400).json({ error: 'bad state' });
    // E60.1 — the state is signed, but states issued before the return
    // allowlist existed may still be around: re-check the origin.
    const returnOrigin = pickReturnOrigin(state.returnOrigin, publicBaseUrl(req), ALLOWED_RETURN_ORIGINS);
    try {
        const identity = await exchangeGithubCode(fetch,
            { ...GITHUB_CFG, redirectUri: `${publicBaseUrl(req)}/auth/github/callback` },
            String(req.query?.code ?? ''));
        if (!identity) return res.redirect(`${returnOrigin}/?authError=exchange-failed`);
        const account = accountStore.upsertOAuthAccount(
            'github', identity.providerUserId, identity.displayName, identity.avatarUrl, Date.now());
        completeLogin(res, returnOrigin, account);
    } catch (err) {
        logErrorLimited('auth-callback', 'github login failed', err);
        if (!res.headersSent) res.redirect(`${returnOrigin}/?authError=exchange-failed`);
    }
});

// Dev/test-only fake provider — exercises the WHOLE pipeline without
// real OAuth credentials. Hard-off in production.
app.get('/auth/fake', (req: any, res: any) => {
    if (!FAKE_AUTH_ENABLED) return res.status(404).json({ error: 'not found' });
    const name = String(req.query?.name ?? '').slice(0, 32);
    if (!name) return res.status(400).json({ error: 'name required' });
    const account = accountStore.upsertOAuthAccount('fake', name, name, '', Date.now());
    if (account.bannedAt) return res.status(403).json({ error: 'banned' });
    const token = makeToken(account.id, AUTH_SECRET);
    setAuthCookie(res, token);
    if (req.query?.format === 'json') {
        return res.json({ token, account: { id: account.id, displayName: account.displayName } });
    }
    const origin = returnOriginFor(req);
    res.redirect(`${origin}/?authToken=${encodeURIComponent(token)}`);
});

app.get('/auth/me', (req: any, res: any) => {
    const acct = resolveAccount(req);
    if (!acct) return res.json({ account: null });
    res.json({
        account: {
            id: acct.id,
            provider: acct.provider,
            displayName: acct.displayName,
            avatarUrl: acct.avatarUrl,
            admin: isAdminAccount(acct),
        },
    });
});

app.post('/auth/logout', (_req: any, res: any) => {
    res.setHeader('Set-Cookie', `${AUTH_COOKIE_NAME}=; Path=/; HttpOnly; Max-Age=0`);
    res.json({ ok: true });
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

// E58.3 — liveness + a quick ops snapshot. `bootAtMs` doubles as the
// stale-server detector from the E52 debugging gotcha (a probe/human
// can spot a days-old process at a glance).
const SERVER_BOOT_MS = Date.now();
app.get('/healthz', (_req: any, res: any) => {
    const rooms = roomStore.listPublic();
    res.json({
        ok: true,
        bootAtMs: SERVER_BOOT_MS,
        uptimeSec: Math.floor((Date.now() - SERVER_BOOT_MS) / 1000),
        wsConnections: wss.clients.size,
        publicRooms: rooms.length,
        playersInRooms: rooms.reduce((acc: number, r: any) => acc + r.participantCount, 0),
        hardening: hardeningStats,
    });
});

// P093 — in production serve the prebuilt static bundle off the same
// process. nginx upstream can stay a single port; the dev server keeps
// its webpack-dev-server flow untouched (NODE_ENV !== 'production').
if (process.env.NODE_ENV === 'production') {
    const distDir = path.join(__dirname, 'dist');
    if (fs.existsSync(distDir)) {
        app.use(express.static(distDir, { maxAge: '1h' }));
        app.get('*', (_req: any, res: any) => {
            const indexPath = path.join(distDir, 'index.html');
            if (fs.existsSync(indexPath)) res.sendFile(indexPath);
            else res.status(404).send('not found');
        });
    } else {
        console.warn('[prod] NODE_ENV=production but ./dist/ is missing — static serving disabled');
    }
}

// --- Live debug log (E14 follow-up) ---
// Client emits batched events when ?debug=1 is set. We append JSONL to a
// per-server-restart file so I can tail it while the user plays.

const LIVE_DEBUG_DIR = path.join(__dirname, 'logs', 'live-debug');
const LIVE_DEBUG_FILE = path.join(LIVE_DEBUG_DIR, `session-${Date.now()}.jsonl`);
let liveDebugStream: import('fs').WriteStream | null = null;
let liveDebugBytes = 0;
if (DEBUG_LOG_ENABLED) {
    fs.mkdirSync(LIVE_DEBUG_DIR, { recursive: true });
    liveDebugStream = fs.createWriteStream(LIVE_DEBUG_FILE, { flags: 'a' });
    liveDebugStream.write(JSON.stringify({ t: Date.now(), kind: 'server-start', file: LIVE_DEBUG_FILE }) + '\n');
}

if (DEBUG_LOG_ENABLED) app.post('/debug-log', (req: Request, res: Response) => {
    const events = Array.isArray(req.body?.events) ? req.body.events : null;
    if (!events) {
        return res.status(400).json({ error: 'expected { events: [...] }' });
    }
    // P090 — cap the per-request event count so a misbehaving client
    // can't fill the disk in one POST. The 10 MB body cap is the outer
    // gate; this is the inner sanity check.
    if (events.length > DEBUG_LOG_MAX_EVENTS) {
        return res.status(413).json({ error: `events length > ${DEBUG_LOG_MAX_EVENTS}` });
    }
    const tServer = Date.now();
    const lines = events.map((e: any) => JSON.stringify({ ...e, tServer })).join('\n') + '\n';
    // E60.1 — the file stops growing at a byte cap (per server run).
    const bytes = Buffer.byteLength(lines);
    if (liveDebugBytes + bytes > DEBUG_LOG_MAX_FILE_BYTES) {
        return res.status(507).json({ error: 'debug log full', reason: 'restart the server to start a new file' });
    }
    liveDebugBytes += bytes;
    liveDebugStream.write(lines);
    res.json({ ok: true, accepted: events.length });
});

if (DEBUG_LOG_ENABLED) app.get('/debug-log/file', (_req: any, res: any) => {
    res.json({ file: LIVE_DEBUG_FILE });
});

const PORT = Number(process.env.PORT) || 3000;
server.listen(PORT, () => {
    console.log(`Listening on port ${PORT}`);
    console.log(DEBUG_LOG_ENABLED ? `Live debug log: ${LIVE_DEBUG_FILE}` : 'Live debug log: off');
});

export {};
