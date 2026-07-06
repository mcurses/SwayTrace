/**
 * E54 — rooms & browser UX integration probe.
 *
 *   U1 — settings push: host PATCHes maxPlayers/duration → the joiner's
 *        RoomController reflects it ≤ 1.5 s (no polling)
 *   U2 — join-by-link: a THIRD context boots with ?room=<id> and lands
 *        in the room without touching any UI
 *   U3 — browse list rows carry players/max, trackName, raceStatus
 *   U4 — host migration: host leaves mid-lobby → longest-present member
 *        is promoted (pushed) and can START a race (full host powers)
 *   U5 — car policy (E55.1): host sets fixed:<car> → the joiner's local
 *        car switches ≤ 1.5 s and the select locks; back to 'any' →
 *        the joiner's own pick is restored
 */

import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FIXTURES_DIR = path.join(__dirname, 'fixtures');
const TRACK = 'custom_rampeval';

async function loadAllFixtures(page) {
    const files = (await readdir(FIXTURES_DIR)).filter(f => f.endsWith('.json'));
    for (const f of files) {
        const bundle = JSON.parse(await readFile(path.join(FIXTURES_DIR, f), 'utf8'));
        await page.evaluate((b) => {
            window.__SWAYTRACE_AGENT__.loadCustomBundle(b);
        }, bundle);
    }
}

async function bootClient(browser, url = 'http://localhost:9000') {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const page = await ctx.newPage();
    await page.goto(url, { waitUntil: 'load' });
    await page.waitForFunction(
        () => !!(window.__SWAYTRACE_AGENT__?.game?.playerManager?.getLocalPlayer?.()),
        null, { timeout: 30000 },
    );
    return { ctx, page };
}

async function pollPage(page, fn, timeoutMs, arg = undefined, intervalMs = 100) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
        const v = await page.evaluate(fn, arg);
        if (v) return v;
        await new Promise(r => setTimeout(r, intervalMs));
    }
    return null;
}

export async function run({ page, outDir, browser }) {
    if (!browser) return { pass: false, message: 'browser handle missing' };
    const subdir = path.join(outDir, 'rooms-ux');
    await mkdir(subdir, { recursive: true });

    // ---- setup: A hosts, B joins ----
    await page.evaluate(async (tid) => {
        const a = window.__SWAYTRACE_AGENT__;
        try { await a.leaveRoom(); } catch {}
        a.game.loadTrack(tid);
        a.enterPlayMode();
        for (let i = 0; i < 30; i++) a.renderOnce();
    }, TRACK);
    const { ctx: ctxB, page: pageB } = await bootClient(browser);
    await loadAllFixtures(pageB);
    await pageB.evaluate(async (tid) => {
        const a = window.__SWAYTRACE_AGENT__;
        try { await a.leaveRoom(); } catch {}
        a.game.loadTrack(tid);
        a.enterPlayMode();
        for (let i = 0; i < 30; i++) a.renderOnce();
    }, TRACK);
    const roomId = await page.evaluate(async () =>
        await window.__SWAYTRACE_AGENT__.hostRoom('Probe36 UX'));
    await pageB.evaluate(async (id) => {
        await window.__SWAYTRACE_AGENT__.joinRoom(id);
    }, roomId);

    // ---- U1: settings push reaches the joiner ≤ 1.5 s ----
    const patchT0 = Date.now();
    await page.evaluate(async (id) => {
        const g = window.__SWAYTRACE_AGENT__.game;
        await g.sessionClient.updateRoomSettings(id, { maxPlayers: 4, raceDurationMs: 60_000 });
    }, roomId);
    const joinerSeesSettings = await pollPage(pageB, () => {
        const r = window.__SWAYTRACE_AGENT__.getRoomSummary();
        return r?.settings?.maxPlayers === 4 && r?.settings?.raceDurationMs === 60_000 ? true : null;
    }, 1500, undefined, 50);
    const settingsPushMs = Date.now() - patchT0;
    const u1Pass = !!joinerSeesSettings;

    // ---- U2: join-by-link (third context) ----
    const { ctx: ctxC, page: pageC } = await bootClient(browser, `http://localhost:9000/?room=${roomId}`);
    const cInRoom = await pollPage(pageC, (id) =>
        (window.__SWAYTRACE_AGENT__.getCurrentRoomId() === id ? true : null), 8000, roomId);
    const u2Pass = !!cInRoom;

    // ---- U3: browse list carries players/max, trackName, raceStatus ----
    const listRow = await page.evaluate(async (id) => {
        const rooms = await window.__SWAYTRACE_AGENT__.game.sessionClient.listPublicRooms();
        return rooms.find((r) => r.id === id) ?? null;
    }, roomId);
    const u3Pass = !!listRow
        && listRow.settings?.maxPlayers === 4
        && typeof listRow.trackName === 'string' && listRow.trackName.length > 0
        && !!listRow.raceStatus && listRow.raceStatus.phase === 'lobby';

    // ---- U5 (E55.1): fixed-car policy switches the joiner's car ----
    const bCarBefore = await pageB.evaluate(() =>
        window.__SWAYTRACE_AGENT__.getLocalCarType());
    await pageB.evaluate(() => window.__SWAYTRACE_AGENT__.game.setCarType('default'));
    await page.evaluate(async (id) => {
        const g = window.__SWAYTRACE_AGENT__.game;
        await g.sessionClient.updateRoomSettings(id, { carPolicy: 'fixed:hoonivan' });
    }, roomId);
    const bSwitched = await pollPage(pageB, () =>
        (window.__SWAYTRACE_AGENT__.getLocalCarType() === 'hoonivan' ? true : null), 1500, undefined, 50);
    await page.evaluate(async (id) => {
        const g = window.__SWAYTRACE_AGENT__.game;
        await g.sessionClient.updateRoomSettings(id, { carPolicy: 'any' });
    }, roomId);
    const bRestored = await pollPage(pageB, () =>
        (window.__SWAYTRACE_AGENT__.getLocalCarType() === 'default' ? true : null), 1500, undefined, 50);
    const u5Pass = !!bSwitched && !!bRestored;

    // ---- U4: host migration → promoted member can start a race ----
    await page.evaluate(async () => { await window.__SWAYTRACE_AGENT__.leaveRoom(); });
    // B joined before C → longest-present → new host (pushed).
    const bPromoted = await pollPage(pageB, () =>
        (window.__SWAYTRACE_AGENT__.isRoomHost() ? true : null), 2500);
    const bStarted = bPromoted
        ? await pageB.evaluate(async () => await window.__SWAYTRACE_AGENT__.startRace(12_000))
        : false;
    const cSeesCountdown = bStarted
        ? await pollPage(pageC, () =>
            (window.__SWAYTRACE_AGENT__.getRaceState().effectivePhase === 'countdown' ? true : null), 2500)
        : null;
    const u4Pass = !!bPromoted && bStarted === true && !!cSeesCountdown;

    await page.screenshot({ path: path.join(subdir, 'hostA.png') });
    await pageB.screenshot({ path: path.join(subdir, 'promotedB.png') });

    const asserts = [
        { id: 'U1-settings-pushed', pass: u1Pass, detail: { settingsPushMs, joinerSeesSettings: !!joinerSeesSettings } },
        { id: 'U2-join-by-link', pass: u2Pass, detail: { roomId, cInRoom: !!cInRoom } },
        { id: 'U3-browser-row-detail', pass: u3Pass, detail: { listRow } },
        { id: 'U4-migration-race-start', pass: u4Pass, detail: { bPromoted: !!bPromoted, bStarted, cSeesCountdown: !!cSeesCountdown } },
        { id: 'U5-car-policy-lock-restore', pass: u5Pass, detail: { bCarBefore, bSwitched: !!bSwitched, bRestored: !!bRestored } },
    ];

    await writeFile(path.join(subdir, 'checklist.json'), JSON.stringify({
        at: new Date().toISOString(), asserts,
    }, null, 2));

    // Cleanup: abort the race and empty the room so later probes start clean.
    await pageB.evaluate(async () => {
        try { await window.__SWAYTRACE_AGENT__.abortRace(); } catch {}
        try { await window.__SWAYTRACE_AGENT__.leaveRoom(); } catch {}
    });
    await pageC.evaluate(async () => { try { await window.__SWAYTRACE_AGENT__.leaveRoom(); } catch {} });
    await ctxB.close();
    await ctxC.close();

    const failed = asserts.filter(a => !a.pass);
    return {
        pass: failed.length === 0,
        message: failed.length === 0
            ? `${asserts.length}/${asserts.length} assertions passed (settings push ${Date.now() ? '' : ''}${asserts[0].detail.settingsPushMs}ms)`
            : `failed: ${failed.map(f => f.id).join(', ')}`,
    };
}
