/**
 * E29.6 — multiplayer integration probe.
 *
 * Spawns a second browser context inside the harness to simulate two
 * real players connected to the same server. Walks the full loop:
 *   A1 — both players see each other as remote cars on the same track
 *   A2 — room membership wins over trackId mismatch: when P2 switches
 *        to a different track WHILE STILL IN THE ROOM with P1, P1 keeps
 *        seeing P2 (P094 changed the trackId filter to defer to room
 *        membership). Outside-room temp sessions still get the filter.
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

    // ---- A2 (P094) — host changes track, joiner follows.
    // New design: host owns the track; Game.loadTrack auto-publishes
    // a local-only `custom_*` and propagates to the room via
    // RoomController.setTrack. Joiner polls /rooms/:id every 5 s and
    // calls Game.loadTrack on the announced trackId (fetching the
    // shared bundle if missing). Pass = both pages end up on the same
    // (server-resolvable) trackId.
    await page.evaluate(async (tid) => {
        const a = window.__SWAYTRACE_AGENT__;
        a.game.loadTrack(tid);
        for (let i = 0; i < 30; i++) a.renderOnce();
    }, TRACK_B);
    await new Promise((r) => setTimeout(r, 6500));
    await page2.evaluate(() => { for (let i = 0; i < 5; i++) window.__SWAYTRACE_AGENT__.renderOnce(); });
    const p1Track = await page.evaluate(() => window.__SWAYTRACE_AGENT__.getCurrentTrackId());
    const p2Track = await page2.evaluate(() => window.__SWAYTRACE_AGENT__.getCurrentTrackId());
    const a2Pass = !!p1Track && p1Track === p2Track;
    const debugTracks = {
        p1LocalTrack: p1Track,
        p1OutboundTrack: await page.evaluate(() => window.__SWAYTRACE_AGENT__.getOutboundTrackId()),
        p2LocalTrack: p2Track,
        p2OutboundTrack: await page2.evaluate(() => window.__SWAYTRACE_AGENT__.getOutboundTrackId()),
    };

    // Bring everyone back to TRACK_A via host-authority. Joiner is
    // pulled along by the next poll cycle; no direct loadTrack on the
    // joiner side (that would defect from the room contract).
    await page.evaluate((tid) => { window.__SWAYTRACE_AGENT__.game.loadTrack(tid); }, TRACK_A);
    await new Promise((r) => setTimeout(r, 6500));
    await page2.evaluate(() => {
        for (let i = 0; i < 30; i++) window.__SWAYTRACE_AGENT__.renderOnce();
    });
    await new Promise((r) => setTimeout(r, 500));
    await page.evaluate(() => { for (let i = 0; i < 5; i++) window.__SWAYTRACE_AGENT__.renderOnce(); });
    const seenByP1Again = await page.evaluate(() => window.__SWAYTRACE_AGENT__.getRemotePlayers());

    // ---- A3: P1's view of P2's carType ----
    const a3Pass = seenByP1Again.length >= 1
        && typeof seenByP1Again[0].carType === 'string'
        && seenByP1Again[0].carType.length > 0;

    // ---- A4: P1 broadcasts lap finish, P2 receives ----
    // Use the CURRENT trackId (post-auto-publish) — not the literal
    // TRACK_A constant. Game's onRemoteLapFinishes drops events whose
    // trackId doesn't match `this.session.trackName`, and after P094's
    // auto-publish that's the `shared_*` form.
    const beforeCount = await page2.evaluate(() => window.__SWAYTRACE_AGENT__.getRemoteLapFinishCount());
    await page.evaluate(() => {
        const a = window.__SWAYTRACE_AGENT__;
        const lp = a.game.playerManager.getLocalPlayer();
        a.game.net.queueLapFinish({
            playerId: lp.id,
            playerName: lp.name || 'P1',
            trackId: a.getCurrentTrackId(),
            lapMs: 30500,
            lapNumber: 7,
        });
    });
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
        { id: 'A2-host-changes-joiner-follows', pass: a2Pass, detail: { p1Track, p2Track, debugTracks } },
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
