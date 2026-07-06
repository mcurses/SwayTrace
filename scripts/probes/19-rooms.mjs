/**
 * E31.6 — multiplayer rooms integration probe.
 *
 * Spawns a second browser context, walks the full room lifecycle, and
 * asserts:
 *   T1 — both pages on the same fixture trackId in temp sessions see
 *        *zero* remote players (server-side roomId filter, "(i) truly
 *        private")
 *   T2 — page 1 hosts a room, page 2 joins; both pages now see each
 *        other as remotes
 *   T3 — page 1 (host) setTrack to a different fixture; page 2's
 *        controller polls within 5 s and follows
 *   T4 — page 1 leaves (host); E54.4: page 2 is PROMOTED to host of
 *        the same room (migration replaced the old destroy-on-host-
 *        leave; the room dies only when the last member leaves)
 */

import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FIXTURES_DIR = path.join(__dirname, 'fixtures');

const TRACK_A = 'custom_rampeval';
const TRACK_B = 'custom_rampsteep';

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
    await page.goto('http://localhost:9000', { waitUntil: 'load' });
    await page.waitForFunction(
        () => !!(window.__SWAYTRACE_AGENT__?.game?.playerManager?.getLocalPlayer?.()),
        null, { timeout: 30000 },
    );
    await loadAllFixtures(page);
    return { ctx, page };
}

async function settle(...pages) {
    await new Promise((r) => setTimeout(r, 600));
    for (const p of pages) {
        await p.evaluate(() => { for (let i = 0; i < 5; i++) window.__SWAYTRACE_AGENT__.renderOnce(); });
    }
}

export async function run({ page, outDir, browser }) {
    if (!browser) return { pass: false, message: 'browser handle missing' };
    const subdir = path.join(outDir, 'rooms');
    await mkdir(subdir, { recursive: true });

    // ---- P1 setup ----
    await page.evaluate(async (tid) => {
        const a = window.__SWAYTRACE_AGENT__;
        // Clean up any inherited room from a prior probe in the same
        // harness run; without this, P1 may still be hosting from
        // probe 16 and T1's "isolated temp" assertion breaks.
        try { await a.leaveRoom(); } catch {}
        a.game.loadTrack(tid);
        a.enterPlayMode();
        for (let i = 0; i < 30; i++) a.renderOnce();
    }, TRACK_A);

    // ---- P2 setup ----
    const { ctx: ctx2, page: page2 } = await bootP2(browser);
    await page2.evaluate(async (tid) => {
        const a = window.__SWAYTRACE_AGENT__;
        a.game.loadTrack(tid);
        a.enterPlayMode();
        for (let i = 0; i < 30; i++) a.renderOnce();
    }, TRACK_A);

    // Longer than STALE_REMOTE_MS so any inherited stale remote from
    // an earlier probe gets pruned before T1 reads the list.
    await new Promise((r) => setTimeout(r, 3500));
    await page.evaluate(() => { for (let i = 0; i < 5; i++) window.__SWAYTRACE_AGENT__.renderOnce(); });
    await page2.evaluate(() => { for (let i = 0; i < 5; i++) window.__SWAYTRACE_AGENT__.renderOnce(); });

    // T1 — temp sessions, no cross-vision
    const tempP1 = await page.evaluate(() => window.__SWAYTRACE_AGENT__.getRemotePlayers());
    const tempP2 = await page2.evaluate(() => window.__SWAYTRACE_AGENT__.getRemotePlayers());
    const t1Pass = tempP1.length === 0 && tempP2.length === 0;

    // T2 — P1 hosts, P2 joins
    const roomId = await page.evaluate(async () => {
        return await window.__SWAYTRACE_AGENT__.hostRoom('Probe Lobby');
    });
    await settle(page);
    const joined = await page2.evaluate(async (id) => {
        return await window.__SWAYTRACE_AGENT__.joinRoom(id);
    }, roomId);
    await settle(page, page2);

    const seenByP1 = await page.evaluate(() => window.__SWAYTRACE_AGENT__.getRemotePlayers());
    const seenByP2 = await page2.evaluate(() => window.__SWAYTRACE_AGENT__.getRemotePlayers());
    const t2Pass = !!roomId && joined === true
        && seenByP1.length >= 1 && seenByP2.length >= 1;

    // T3 — P1 setTrack → P2 follows after the 5 s poll
    await page.evaluate(async (tid) => {
        return await window.__SWAYTRACE_AGENT__.setRoomTrack(tid);
    }, TRACK_B);
    // Wait one full poll interval + slack.
    await new Promise((r) => setTimeout(r, 5500));
    await page2.evaluate(() => { for (let i = 0; i < 5; i++) window.__SWAYTRACE_AGENT__.renderOnce(); });
    const p2Track = await page2.evaluate(() => window.__SWAYTRACE_AGENT__.getCurrentTrackId());
    const t3Pass = p2Track === TRACK_B;

    // T4 — P1 leaves (host) → E54.4 host migration: P2 stays in the
    // room and becomes its host (pushed, so well under the old 5 s poll).
    await page.evaluate(async () => { await window.__SWAYTRACE_AGENT__.leaveRoom(); });
    await new Promise((r) => setTimeout(r, 1500));
    const p2RoomId = await page2.evaluate(() => window.__SWAYTRACE_AGENT__.getCurrentRoomId());
    const p2IsHost = await page2.evaluate(() => window.__SWAYTRACE_AGENT__.isRoomHost());
    const t4Pass = p2RoomId === roomId && p2IsHost === true;
    // Cleanup: last member leaves → room dies.
    await page2.evaluate(async () => { await window.__SWAYTRACE_AGENT__.leaveRoom(); });

    await page.screenshot({ path: path.join(subdir, 'p1.png') });
    await page2.screenshot({ path: path.join(subdir, 'p2.png') });

    const asserts = [
        { id: 'T1-temp-isolated',       pass: t1Pass, detail: { tempP1: tempP1.length, tempP2: tempP2.length } },
        { id: 'T2-join-shares-vision',  pass: t2Pass, detail: { roomId, joined, seenByP1: seenByP1.length, seenByP2: seenByP2.length } },
        { id: 'T3-host-setTrack-follows', pass: t3Pass, detail: { p2Track, expected: TRACK_B } },
        { id: 'T4-host-leaves-migrates', pass: t4Pass, detail: { p2RoomId, expectedRoom: roomId, p2IsHost } },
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
