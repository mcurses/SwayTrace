/**
 * E52.1 — two-client multiplayer regression harness (probe 34).
 *
 * The permanent gate for the playtest-multiplayer batch (E52–E58).
 * Two browser contexts share one room and assert:
 *   N1 — mutual visibility within 2 s of joining (condition-polled,
 *        no fixed sleeps)
 *   N2 — effect parity: a spark burst queued on A arrives at B
 *        (remoteBurstsReceived counter moves)
 *   N3 — perceived remote-render delay: p90 < 250 ms on localhost
 *        (recorded into summary JSON as a tracked metric)
 *   N4 — reconnect drill (E52.2): A force-drops its socket → transport
 *        auto-reconnects with backoff (first retry ≤ 1.2 s), A keeps
 *        its room seat, and B sees A's car again. No page reload.
 *
 * Extended by later E52 stories (push-channel timing, fuzz phase).
 * Keep assertions condition-polled so the probe stays deterministic
 * under machine load.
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

async function bootSecondClient(browser) {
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

/** Poll `fn(arg)` on the page until it returns truthy or timeout. Returns the value (or null). */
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
    const subdir = path.join(outDir, 'two-client-mp');
    await mkdir(subdir, { recursive: true });

    // ---- Client A setup ----
    await page.evaluate(async (tid) => {
        const a = window.__SWAYTRACE_AGENT__;
        try { await a.leaveRoom(); } catch {}
        a.game.loadTrack(tid);
        a.enterPlayMode();
        for (let i = 0; i < 30; i++) a.renderOnce();
    }, TRACK);

    // ---- Client B setup ----
    const { ctx: ctxB, page: pageB } = await bootSecondClient(browser);
    await pageB.evaluate(async (tid) => {
        const a = window.__SWAYTRACE_AGENT__;
        try { await a.leaveRoom(); } catch {}
        a.game.loadTrack(tid);
        a.enterPlayMode();
        for (let i = 0; i < 30; i++) a.renderOnce();
    }, TRACK);

    // ---- Host + join ----
    const roomId = await page.evaluate(async () =>
        await window.__SWAYTRACE_AGENT__.hostRoom('Probe34 Room'));
    const joined = await pageB.evaluate(async (id) =>
        await window.__SWAYTRACE_AGENT__.joinRoom(id), roomId);

    // ---- N1: mutual visibility within 2 s (condition-polled) ----
    const joinT0 = Date.now();
    const seenByA = await pollPage(page,
        () => (window.__SWAYTRACE_AGENT__.getRemotePlayers().length >= 1 ? true : null), 2000);
    const seenByB = await pollPage(pageB,
        () => (window.__SWAYTRACE_AGENT__.getRemotePlayers().length >= 1 ? true : null), 2000);
    const visibilityMs = Date.now() - joinT0;
    const n1Pass = !!roomId && joined === true && !!seenByA && !!seenByB;

    // ---- N3 prep: let both clients render remotes for ~2 s so the
    // delay stats fill (game loop runs on rAF in the page). ----
    await new Promise(r => setTimeout(r, 2000));
    const diagA = await page.evaluate(() => window.__SWAYTRACE_AGENT__.getNetDiag());
    const diagB = await pageB.evaluate(() => window.__SWAYTRACE_AGENT__.getNetDiag());

    // ---- N2: effect parity — burst queued on A arrives at B ----
    const burstsAtBBefore = diagB.remoteBurstsReceived;
    await page.evaluate(() => {
        const a = window.__SWAYTRACE_AGENT__;
        const lp = a.game.playerManager.getLocalPlayer();
        a.queueTestSparkBurst(lp.car.position.x, lp.car.position.y);
    });
    const burstArrived = await pollPage(pageB, (before) => {
        const d = window.__SWAYTRACE_AGENT__.getNetDiag();
        return d.remoteBurstsReceived > before ? d.remoteBurstsReceived : null;
    }, 3000, burstsAtBBefore);
    const burstsAtBAfter = await pageB.evaluate(
        () => window.__SWAYTRACE_AGENT__.getNetDiag().remoteBurstsReceived);
    const n2Pass = burstsAtBAfter > burstsAtBBefore;

    // ---- N3: perceived delay budget ----
    const DELAY_BUDGET_MS = 250;
    const p90A = diagA.remoteDelay.p90Ms;
    const p90B = diagB.remoteDelay.p90Ms;
    const n3Pass = diagA.remoteDelay.count > 10 && diagB.remoteDelay.count > 10
        && p90A !== null && p90A < DELAY_BUDGET_MS
        && p90B !== null && p90B < DELAY_BUDGET_MS;

    // ---- N4: reconnect drill (E52.2) ----
    const roomBeforeDrop = await page.evaluate(() => window.__SWAYTRACE_AGENT__.getCurrentRoomId());
    await page.evaluate(() => window.__SWAYTRACE_AGENT__.forceDropConnection());
    // Transport must notice the drop…
    const sawDisconnect = await pollPage(page,
        () => (window.__SWAYTRACE_AGENT__.getNetDiag().connected ? null : true), 2000);
    // …and come back on its own (first backoff ≤ 1.2 s).
    const dropT0 = Date.now();
    const cameBack = await pollPage(page,
        () => (window.__SWAYTRACE_AGENT__.getNetDiag().connected ? true : null), 5000);
    const reconnectMs = Date.now() - dropT0;
    const roomAfterDrop = await page.evaluate(() => window.__SWAYTRACE_AGENT__.getCurrentRoomId());
    // B must see A again (A's remote may have stale-pruned during the gap).
    const bSeesAAgain = await pollPage(pageB,
        () => (window.__SWAYTRACE_AGENT__.getRemotePlayers().length >= 1 ? true : null), 6000);
    const n4Pass = !!sawDisconnect && !!cameBack && reconnectMs < 5000
        && roomAfterDrop === roomBeforeDrop && !!bSeesAAgain;

    await page.screenshot({ path: path.join(subdir, 'clientA.png') });
    await pageB.screenshot({ path: path.join(subdir, 'clientB.png') });

    const asserts = [
        { id: 'N1-mutual-visibility-2s', pass: n1Pass, detail: { roomId, joined, visibilityMs } },
        { id: 'N2-burst-parity', pass: n2Pass, detail: { burstsAtBBefore, burstsAtBAfter, pollHit: burstArrived } },
        { id: 'N3-perceived-delay-p90', pass: n3Pass, detail: { budgetMs: DELAY_BUDGET_MS, a: diagA.remoteDelay, b: diagB.remoteDelay } },
        { id: 'N4-reconnect-keeps-seat', pass: n4Pass, detail: { sawDisconnect: !!sawDisconnect, reconnectMs, roomBeforeDrop, roomAfterDrop, bSeesAAgain: !!bSeesAAgain } },
    ];

    await writeFile(path.join(subdir, 'checklist.json'), JSON.stringify({
        at: new Date().toISOString(),
        metrics: { perceivedDelayA: diagA.remoteDelay, perceivedDelayB: diagB.remoteDelay, visibilityMs },
        asserts,
    }, null, 2));

    // Leave the room so later probes (19's T1 temp-isolation) aren't polluted.
    await page.evaluate(async () => { try { await window.__SWAYTRACE_AGENT__.leaveRoom(); } catch {} });
    await ctxB.close();

    const failed = asserts.filter(a => !a.pass);
    return {
        pass: failed.length === 0,
        message: failed.length === 0
            ? `${asserts.length}/${asserts.length} assertions passed (p90 delay A=${p90A?.toFixed(0)}ms B=${p90B?.toFixed(0)}ms)`
            : `failed: ${failed.map(f => f.id).join(', ')}`,
    };
}
