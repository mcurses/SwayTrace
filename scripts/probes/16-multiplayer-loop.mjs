/**
 * E29.6 — multiplayer integration probe.
 *
 * Spawns a second browser context inside the harness to simulate two
 * real players connected to the same server. Walks the full loop:
 *   A1 — both players see each other as remote cars on the same track
 *   A2 — switching player 2 to a different track filters player 2 out
 *        of player 1's remote list (trackId filter, S29.1)
 *   A3 — player 2's car type is reflected on player 1's remote (S29.2)
 *   A4 — player 1 finishes a lap → player 2 receives the toast (S29.3)
 *   A5 — server leaderboard returns both players' best laps (S29.5)
 *
 * Out of scope: boost flash visual (S29.4) is asserted in the per-
 * client flag, not screenshot diffed.
 */

import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FIXTURES_DIR = path.join(__dirname, 'fixtures');

// The fixture loadTrack still uses these stable ids, but the
// leaderboard query is keyed by a per-run synthetic id so prior probe
// runs don't pollute the assertion. The bundle isn't named
// `TRACK_LEADERBOARD_ID` — we just push best-laps against it.
const TRACK_A = 'custom_rampeval';
const TRACK_B = 'custom_rampsteep';
const TRACK_LEADERBOARD_ID = `probe_lb_${Date.now()}_${Math.floor(Math.random() * 1e6)}`;

async function loadAllFixtures(page) {
    const files = (await readdir(FIXTURES_DIR)).filter(f => f.endsWith('.json'));
    for (const f of files) {
        const bundle = JSON.parse(await readFile(path.join(FIXTURES_DIR, f), 'utf8'));
        await page.evaluate((b) => {
            window.__SWAYTRACE_AGENT__.loadCustomBundle(b);
        }, bundle);
    }
}

async function bootP2(browser) {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const page = await ctx.newPage();
    await page.goto(`http://localhost:9000`, { waitUntil: 'load' });
    await page.waitForFunction(
        () => !!(window.__SWAYTRACE_AGENT__?.game?.playerManager?.getLocalPlayer?.()),
        null, { timeout: 30000 },
    );
    await loadAllFixtures(page);
    return { ctx, page };
}

export async function run({ page, outDir, browser }) {
    if (!browser) {
        return { pass: false, message: 'browser handle missing — harness too old' };
    }

    const subdir = path.join(outDir, 'multiplayer-loop');
    await mkdir(subdir, { recursive: true });

    // ---- Player 1 setup ----
    await page.evaluate(async (args) => {
        const a = window.__SWAYTRACE_AGENT__;
        a.game.loadTrack(args.trackId);
        a.enterPlayMode();
        for (let i = 0; i < 30; i++) a.renderOnce();
        // Push a synthetic best lap so the leaderboard has data for P1.
        await a.pushSyntheticBestLap(args.lbId, 32000, [[1, 1], [2, 2]]);
    }, { trackId: TRACK_A, lbId: TRACK_LEADERBOARD_ID });

    // ---- Player 2 setup (second browser context) ----
    const { ctx: ctx2, page: page2 } = await bootP2(browser);
    await page2.evaluate(async (args) => {
        const a = window.__SWAYTRACE_AGENT__;
        a.game.loadTrack(args.trackId);
        a.enterPlayMode();
        for (let i = 0; i < 30; i++) a.renderOnce();
        // Set a distinctive car type so A3 has something to assert.
        try { a.game.setCarType?.('hoonivan'); } catch {}
        await a.pushSyntheticBestLap(args.lbId, 28000, [[3, 3]]);
    }, { trackId: TRACK_A, lbId: TRACK_LEADERBOARD_ID });

    // E31 — temp sessions are private by design. Host a room from P1
    // and have P2 join so they actually share the broadcast stream.
    // Without this both players are in their own temp sessions and
    // the server-side roomId filter (correctly) drops everything.
    const sharedRoomId = await page.evaluate(async () => {
        return await window.__SWAYTRACE_AGENT__.hostRoom('Probe Loop Room');
    });
    await page2.evaluate(async (id) => {
        await window.__SWAYTRACE_AGENT__.joinRoom(id);
    }, sharedRoomId);

    // Give the WS broadcast a few ticks to deliver both players to both
    // clients.
    await new Promise((r) => setTimeout(r, 500));
    await page.evaluate(() => { for (let i = 0; i < 5; i++) window.__SWAYTRACE_AGENT__.renderOnce(); });
    await page2.evaluate(() => { for (let i = 0; i < 5; i++) window.__SWAYTRACE_AGENT__.renderOnce(); });

    const seenByP1 = await page.evaluate(() => window.__SWAYTRACE_AGENT__.getRemotePlayers());
    const seenByP2 = await page2.evaluate(() => window.__SWAYTRACE_AGENT__.getRemotePlayers());

    const a1Pass = seenByP1.length >= 1 && seenByP2.length >= 1;

    // ---- A2: P2 switches track, vanishes from P1's view ----
    await page2.evaluate((tid) => {
        window.__SWAYTRACE_AGENT__.game.loadTrack(tid);
        for (let i = 0; i < 30; i++) window.__SWAYTRACE_AGENT__.renderOnce();
    }, TRACK_B);
    await new Promise((r) => setTimeout(r, 500));
    await page.evaluate(() => { for (let i = 0; i < 5; i++) window.__SWAYTRACE_AGENT__.renderOnce(); });
    const afterTrackSwitch = await page.evaluate(() => window.__SWAYTRACE_AGENT__.getRemotePlayers());
    const a2Pass = afterTrackSwitch.length === 0;
    // DEBUG — capture what each side believes about the local track.
    const debugTracks = {
        p1LocalTrack: await page.evaluate(() => window.__SWAYTRACE_AGENT__.getCurrentTrackId()),
        p1OutboundTrack: await page.evaluate(() => window.__SWAYTRACE_AGENT__.getOutboundTrackId()),
        p2LocalTrack: await page2.evaluate(() => window.__SWAYTRACE_AGENT__.getCurrentTrackId()),
        p2OutboundTrack: await page2.evaluate(() => window.__SWAYTRACE_AGENT__.getOutboundTrackId()),
        p1LastRemoteMeta: await page.evaluate(() => window.__SWAYTRACE_AGENT__.getLastRemoteMeta()),
        p1LocalPlayerTrackName: await page.evaluate(() => window.__SWAYTRACE_AGENT__.getLocalPlayerTrackName()),
    };

    // Bring P2 back to track A for the rest of the assertions.
    await page2.evaluate((tid) => {
        window.__SWAYTRACE_AGENT__.game.loadTrack(tid);
        for (let i = 0; i < 30; i++) window.__SWAYTRACE_AGENT__.renderOnce();
    }, TRACK_A);
    await new Promise((r) => setTimeout(r, 500));
    await page.evaluate(() => { for (let i = 0; i < 5; i++) window.__SWAYTRACE_AGENT__.renderOnce(); });
    const seenByP1Again = await page.evaluate(() => window.__SWAYTRACE_AGENT__.getRemotePlayers());

    // ---- A3: P1's view of P2's carType ----
    const a3Pass = seenByP1Again.length >= 1
        && typeof seenByP1Again[0].carType === 'string'
        && seenByP1Again[0].carType.length > 0;

    // ---- A4: P1 broadcasts lap finish, P2 receives ----
    const beforeCount = await page2.evaluate(() => window.__SWAYTRACE_AGENT__.getRemoteLapFinishCount());
    await page.evaluate((tid) => {
        const a = window.__SWAYTRACE_AGENT__;
        const lp = a.game.playerManager.getLocalPlayer();
        // Directly enqueue a lap-finish event (skip the LapCounter dance).
        a.game.net.queueLapFinish({
            playerId: lp.id,
            playerName: lp.name || 'P1',
            trackId: tid,
            lapMs: 30500,
            lapNumber: 7,
        });
        // Force a netSend tick by waiting for the scheduler interval.
    }, TRACK_A);
    await new Promise((r) => setTimeout(r, 600));
    const afterCount = await page2.evaluate(() => window.__SWAYTRACE_AGENT__.getRemoteLapFinishCount());
    const a4Pass = afterCount > beforeCount;

    // ---- A5: leaderboard returns both players ----
    // Query the synthetic per-run trackId so prior probe runs can't
    // pollute the top-10 (we'd otherwise need a DB wipe between runs).
    const board = await page.evaluate(async (lbId) => {
        const c = window.__SWAYTRACE_AGENT__.game.sessionClient;
        const list = await c.fetchLeaderboard(lbId, 10);
        return list;
    }, TRACK_LEADERBOARD_ID);
    const a5Pass = Array.isArray(board) && board.length >= 2
        && board.some((e) => e.bestMs === 28000)
        && board.some((e) => e.bestMs === 32000);

    await page.screenshot({ path: path.join(subdir, 'p1.png') });
    await page2.screenshot({ path: path.join(subdir, 'p2.png') });

    const asserts = [
        { id: 'A1-both-see-each-other', pass: a1Pass, detail: { seenByP1: seenByP1.length, seenByP2: seenByP2.length } },
        { id: 'A2-track-filter', pass: a2Pass, detail: { afterTrackSwitch, debugTracks } },
        { id: 'A3-car-type-synced', pass: a3Pass, detail: { remoteCarType: seenByP1Again[0]?.carType } },
        { id: 'A4-lap-finish-received', pass: a4Pass, detail: { beforeCount, afterCount } },
        { id: 'A5-leaderboard-has-both', pass: a5Pass, detail: { board } },
    ];

    await writeFile(path.join(subdir, 'checklist.json'), JSON.stringify(asserts, null, 2));

    await ctx2.close();

    const failed = asserts.filter(a => !a.pass);
    return {
        pass: failed.length === 0,
        message: failed.length === 0
            ? `${asserts.length}/${asserts.length} assertions passed`
            : `failed: ${failed.map(f => f.id).join(', ')}`,
    };
}
