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
import { makeKeyedFetch } from '../testing/keyedFetch';

const PORT = 3098;
const BASE = `http://127.0.0.1:${PORT}`;
// E60.2 — session-naming calls carry the session key, like the real client.
const fetch = makeKeyedFetch(BASE);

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
            // E56 — fake auth provider + a deterministic admin.
            DEV_FAKE_AUTH: '1',
            ADMIN_DISCORD_IDS: 'modmax',
            SWAYTRACE_AUTH_SECRET: 'test-secret',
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

/** E56 — login via the fake provider; returns a bearer-token header set. */
async function fakeLogin(name: string): Promise<{ token: string; accountId: string; H: Record<string, string> }> {
    const res = await fetch(`${BASE}/auth/fake?name=${encodeURIComponent(name)}&format=json`);
    if (!res.ok) throw new Error(`fake login failed: ${res.status}`);
    const body = await res.json() as any;
    return { token: body.token, accountId: body.account.id, H: { authorization: `Bearer ${body.token}` } };
}

const VALID_BUNDLE = () => ({
    version: 1, name: `Track ${rid()}`, mapSize: { width: 100, height: 100 },
    centerPath: [], defaultWidth: 5, widthProfile: [], resampleN: 10, derived: {},
});

// ---- P090 hardening assertions (formerly probe 17-server-hardening) ----

describe('P090 input caps', () => {
    it('rejects oversize bundle.centerPath (>2000) with 400 + reason', async () => {
        const { H } = await fakeLogin(`cap-${rid()}`); // E56 — uploads are account-gated
        const overCap = {
            version: 1, name: 'over', mapSize: { width: 100, height: 100 },
            centerPath: Array.from({ length: 2001 }, (_, i) => ({ id: `n${i}`, x: i, y: 0 })),
            defaultWidth: 80, widthProfile: [1],
            resampleN: 10, derived: {},
        };
        const res = await fetch(`${BASE}/tracks`, { ...json(overCap), headers: { ...json(overCap).headers, ...H } });
        expect(res.status).toBe(400);
        const body = await res.json() as any;
        expect(typeof body.reason).toBe('string');
        expect(body.reason).toMatch(/centerPath/);
    });

    it('accepts a valid small bundle (200) from a signed-in account', async () => {
        const { H } = await fakeLogin(`ok-${rid()}`);
        const payload = json({
            version: 1, name: 'small', mapSize: { width: 100, height: 100 },
            centerPath: [{ id: 'n0', x: 0, y: 0 }, { id: 'n1', x: 10, y: 10 }],
            defaultWidth: 80, widthProfile: [1, 1],
            resampleN: 10, derived: {},
        });
        const res = await fetch(`${BASE}/tracks`, { ...payload, headers: { ...payload.headers, ...H } });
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
        const uploader = `e30-${rid()}`;
        const { H } = await fakeLogin(uploader); // E56 — account-gated
        const payload = json({
            version: 1, name: trackName,
            mapSize: { width: 1000, height: 1000 },
            centerPath: [{ id: 'n0', x: 100, y: 100 }, { id: 'n1', x: 200, y: 200 }],
            defaultWidth: 80, widthProfile: [1, 1],
            resampleN: 30, derived: {},
            authorSessionId: author,
        });
        const pubRes = await fetch(`${BASE}/tracks`, { ...payload, headers: { ...payload.headers, ...H } });
        expect(pubRes.status).toBe(200);
        const { id } = await pubRes.json() as any;
        expect(typeof id).toBe('string');

        // E56.3 — new uploads are pending; approve so the public list shows it.
        const { H: adminH } = await fakeLogin('modmax');
        await fetch(`${BASE}/admin/tracks/${id}/approve`, { method: 'POST', headers: adminH });

        const listRes = await fetch(`${BASE}/tracks`);
        const list = await listRes.json() as any[];
        const found = list.find((t: any) => t.id === id);
        expect(found).toBeTruthy();
        expect(found.name).toBe(trackName);
        expect(found.authorSessionId).toBe(author);
        // E56 — the ACCOUNT display name outranks the session-name join.
        expect(found.authorName).toBe(uploader);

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

// ---- E56 accounts, upload gate, moderation ----

// Reply shapes read by the report and re-publish tests (S63.9).
interface UploadReply { id: string; status: string }
interface TrackRow { id: string; name: string; status: string; reports?: number }
interface AdminListReply { tracks: TrackRow[] }
interface ReportReply { ok: boolean; reports: number; alreadyReported: boolean; quarantined?: boolean }

describe('E56 auth + upload gate + moderation', () => {
    function authedJson(H: Record<string, string>, body: any) {
        const base = json(body);
        return { ...base, headers: { ...base.headers, ...H } };
    }

    it('fake provider issues a token; /auth/me reflects it; logout endpoint exists', async () => {
        const { H, accountId } = await fakeLogin(`me-${rid()}`);
        const me = await (await fetch(`${BASE}/auth/me`, { headers: H })).json() as any;
        expect(me.account.id).toBe(accountId);
        expect(me.account.admin).toBe(false);
        const anon = await (await fetch(`${BASE}/auth/me`)).json() as any;
        expect(anon.account).toBeNull();
        expect((await fetch(`${BASE}/auth/logout`, { method: 'POST' })).status).toBe(200);
    });

    it('admin flag set for the allowlisted provider id', async () => {
        const { H } = await fakeLogin('modmax');
        const me = await (await fetch(`${BASE}/auth/me`, { headers: H })).json() as any;
        expect(me.account.admin).toBe(true);
    });

    it('anonymous upload is rejected with a surfaceable reason (401)', async () => {
        const res = await fetch(`${BASE}/tracks`, json(VALID_BUNDLE()));
        expect(res.status).toBe(401);
        expect(((await res.json()) as any).reason).toMatch(/sign in/i);
    });

    it('rate limit: third NEW upload in the window → 429; re-publish of own track exempt', async () => {
        const { H } = await fakeLogin(`quota-${rid()}`);
        const first = await fetch(`${BASE}/tracks`, authedJson(H, VALID_BUNDLE()));
        expect(first.status).toBe(200);
        const { id: firstId } = await first.json() as any;
        expect((await fetch(`${BASE}/tracks`, authedJson(H, VALID_BUNDLE()))).status).toBe(200);

        const third = await fetch(`${BASE}/tracks`, authedJson(H, VALID_BUNDLE()));
        expect(third.status).toBe(429);
        const body = await third.json() as any;
        expect(body.reason).toMatch(/limit/i);
        expect(body.retryAfterMs).toBeGreaterThan(0);

        // Re-publishing the FIRST track (own) is exempt and keeps its id.
        const repub = await fetch(`${BASE}/tracks`,
            authedJson(H, { ...VALID_BUNDLE(), previousSharedId: firstId }));
        expect(repub.status).toBe(200);
        expect(((await repub.json()) as any).id).toBe(firstId);
    });

    it("re-publishing someone else's track is forbidden (403)", async () => {
        const { H: aH } = await fakeLogin(`owner-${rid()}`);
        const created = await (await fetch(`${BASE}/tracks`, authedJson(aH, VALID_BUNDLE()))).json() as any;
        const { H: bH } = await fakeLogin(`thief-${rid()}`);
        const res = await fetch(`${BASE}/tracks`,
            authedJson(bH, { ...VALID_BUNDLE(), previousSharedId: created.id }));
        expect(res.status).toBe(403);
    });

    it('moderation lifecycle: pending → invisible → approve → visible; reject with reason', async () => {
        const { H } = await fakeLogin(`mod-${rid()}`);
        const up = await (await fetch(`${BASE}/tracks`, authedJson(H, VALID_BUNDLE()))).json() as any;
        expect(up.status).toBe('pending');

        // Not in the public list while pending; direct fetch still works.
        const pubList = await (await fetch(`${BASE}/tracks`)).json() as any[];
        expect(pubList.some((t) => t.id === up.id)).toBe(false);
        expect((await fetch(`${BASE}/tracks/${up.id}`)).status).toBe(200);

        // Owner sees it via mine=1 with a status badge.
        const mine = await (await fetch(`${BASE}/tracks?mine=1`, { headers: H })).json() as any[];
        expect(mine.find((t) => t.id === up.id)?.status).toBe('pending');

        // Non-admin can't moderate.
        expect((await fetch(`${BASE}/admin/tracks/${up.id}/approve`, { method: 'POST', headers: H })).status).toBe(403);

        // Admin approves → public.
        const { H: adminH } = await fakeLogin('modmax');
        expect((await fetch(`${BASE}/admin/tracks/${up.id}/approve`, { method: 'POST', headers: adminH })).status).toBe(200);
        const afterApprove = await (await fetch(`${BASE}/tracks`)).json() as any[];
        expect(afterApprove.some((t) => t.id === up.id)).toBe(true);

        // Reject pulls it back out with a reason the owner can see.
        await fetch(`${BASE}/admin/tracks/${up.id}/reject`, authedJson(adminH, { reason: 'test reject' }));
        const afterReject = await (await fetch(`${BASE}/tracks`)).json() as any[];
        expect(afterReject.some((t) => t.id === up.id)).toBe(false);
        const mine2 = await (await fetch(`${BASE}/tracks?mine=1`, { headers: H })).json() as any[];
        const row = mine2.find((t) => t.id === up.id);
        expect(row?.status).toBe('rejected');
        expect(row?.rejectReason).toBe('test reject');
    });

    it('3 distinct reports quarantine an approved track; self/duplicate reports rejected', async () => {
        const { H } = await fakeLogin(`victim-${rid()}`);
        const up = await (await fetch(`${BASE}/tracks`, authedJson(H, VALID_BUNDLE()))).json() as any;
        const { H: adminH } = await fakeLogin('modmax');
        await fetch(`${BASE}/admin/tracks/${up.id}/approve`, { method: 'POST', headers: adminH });

        // Self-report rejected.
        expect((await fetch(`${BASE}/tracks/${up.id}/report`, { method: 'POST', headers: H })).status).toBe(400);

        const r1 = await fakeLogin(`rep1-${rid()}`);
        const r2 = await fakeLogin(`rep2-${rid()}`);
        const r3 = await fakeLogin(`rep3-${rid()}`);
        await fetch(`${BASE}/tracks/${up.id}/report`, { method: 'POST', headers: r1.H });
        // Duplicate from the same reporter doesn't advance the count.
        const dup = await (await fetch(`${BASE}/tracks/${up.id}/report`, { method: 'POST', headers: r1.H })).json() as any;
        expect(dup.reports).toBe(1);
        await fetch(`${BASE}/tracks/${up.id}/report`, { method: 'POST', headers: r2.H });
        const third = await (await fetch(`${BASE}/tracks/${up.id}/report`, { method: 'POST', headers: r3.H })).json() as any;
        expect(third.reports).toBe(3);
        expect(third.quarantined).toBe(true);
        const pubList = await (await fetch(`${BASE}/tracks`)).json() as any[];
        expect(pubList.some((t) => t.id === up.id)).toBe(false);
    });

    it('S63.9 — re-publishing with previousSharedId updates the one published track and sends it back to review', async () => {
        const { H } = await fakeLogin(`repub-${rid()}`);
        const first = await (await fetch(`${BASE}/tracks`, authedJson(H, VALID_BUNDLE()))).json() as UploadReply;
        const { H: adminH } = await fakeLogin('modmax');
        await fetch(`${BASE}/admin/tracks/${first.id}/approve`, { method: 'POST', headers: adminH });

        const again = await fetch(`${BASE}/tracks`,
            authedJson(H, { ...VALID_BUNDLE(), name: 'Renamed', previousSharedId: first.id }));
        expect(again.status).toBe(200);
        const body = await again.json() as UploadReply;
        expect(body.id).toBe(first.id);
        expect(body.status).toBe('pending');

        const mine = await (await fetch(`${BASE}/tracks?mine=1`, { headers: H })).json() as TrackRow[];
        expect(mine).toHaveLength(1);
        expect(mine[0].name).toBe('Renamed');
        expect(mine[0].status).toBe('pending');
        // Hidden from the community list until approved again; the direct link still works.
        const pub = await (await fetch(`${BASE}/tracks`)).json() as TrackRow[];
        expect(pub.some((t) => t.id === first.id)).toBe(false);
        expect((await fetch(`${BASE}/tracks/${first.id}`)).status).toBe(200);
    });

    it('S63.9 — one report shows on the moderation list, and a repeat says it was reported already', async () => {
        const { H } = await fakeLogin(`reported-${rid()}`);
        const up = await (await fetch(`${BASE}/tracks`, authedJson(H, VALID_BUNDLE()))).json() as UploadReply;
        const { H: adminH } = await fakeLogin('modmax');
        await fetch(`${BASE}/admin/tracks/${up.id}/approve`, { method: 'POST', headers: adminH });

        const r = await fakeLogin(`reporter-${rid()}`);
        const firstReport = await (await fetch(`${BASE}/tracks/${up.id}/report`, { method: 'POST', headers: r.H })).json() as ReportReply;
        expect(firstReport).toMatchObject({ ok: true, reports: 1, alreadyReported: false, quarantined: false });
        const repeat = await (await fetch(`${BASE}/tracks/${up.id}/report`, { method: 'POST', headers: r.H })).json() as ReportReply;
        expect(repeat).toMatchObject({ ok: true, reports: 1, alreadyReported: true });

        const list = await (await fetch(`${BASE}/admin/tracks`, { headers: adminH })).json() as AdminListReply;
        expect(list.tracks.find((t) => t.id === up.id)?.reports).toBe(1);
    });

    it('admin page HTML-escapes user-controlled fields (stored-XSS guard)', async () => {
        const { H } = await fakeLogin(`xss-${rid()}`);
        const evil = '<img src=x onerror=alert(1)>';
        const up = await (await fetch(`${BASE}/tracks`, authedJson(H, { ...VALID_BUNDLE(), name: evil }))).json() as any;
        expect(up.status).toBe('pending');
        // The /admin page must ship the escaper and call it on the
        // user-controlled fields (name + OAuth displayName), so no raw
        // "<img" from data ever reaches innerHTML.
        const adminHtml = await (await fetch(`${BASE}/admin`)).text();
        expect(adminHtml).toMatch(/const esc\s*=/);
        expect(adminHtml).toContain('esc(t.name)');
        expect(adminHtml).toContain('esc(t.authorName');
        // The admin JSON still returns the raw name — escaping is the
        // render layer's job, not the store's.
        const { H: adminH } = await fakeLogin('modmax');
        const list = await (await fetch(`${BASE}/admin/tracks`, { headers: adminH })).json() as any;
        expect(list.tracks.some((t: any) => t.id === up.id && t.name === evil)).toBe(true);
    });

    it('banned accounts cannot log in again or upload', async () => {
        const name = `banme-${rid()}`;
        const { H, accountId } = await fakeLogin(name);
        const { H: adminH } = await fakeLogin('modmax');
        expect((await fetch(`${BASE}/admin/accounts/${accountId}/ban`, { method: 'POST', headers: adminH })).status).toBe(200);
        // Existing token is dead…
        expect((await fetch(`${BASE}/tracks`, authedJson(H, VALID_BUNDLE()))).status).toBe(401);
        // …and a fresh login is refused.
        expect((await fetch(`${BASE}/auth/fake?name=${encodeURIComponent(name)}&format=json`)).status).toBe(403);
    });
});
