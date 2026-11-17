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
 *   N9 — fuzz (E52.5): seeded-random sequence of host/join/leave/
 *        track-switch/drop/burst cycles across both clients; zero
 *        uncaught exceptions and zero non-allowlisted console errors,
 *        both clients connected + roomed at the end.
 *
 * Keep assertions condition-polled so the probe stays deterministic
 * under machine load.
 */

import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FIXTURES_DIR = path.join(__dirname, 'fixtures');

const TRACK = 'custom_rampeval';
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

    // ---- N5 (E52.3): join is announced to A as a pushed toast ----
    // Checked FIRST because the toast TTL is 4 s.
    const joinToastOnA = await pollPage(page, () => {
        const el = document.querySelector('[data-testid="mp-toasts"]');
        return el && /joined/.test(el.textContent || '') ? true : null;
    }, 3000);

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
    // B must see A's car MOVE again. (Merely "a remote exists" passed
    // even while B was dropping every frame A sent after the reconnect:
    // A's old entry had not been pruned yet. P139.) A parks at a marker
    // spot it has never been at; B must render A there.
    const marker = await page.evaluate(() => {
        const a = window.__SWAYTRACE_AGENT__;
        const p = a.getLocalCarPose();
        const spot = { x: p.x + 137, y: p.y + 61 };
        a.clearPendingSpawn();
        a.setLocalCarPose(spot.x, spot.y, p.layer, p.angle, 0, 0);
        return spot;
    });
    // Budget well under the time A had been connected before the drop:
    // with the old gate B stayed blind for exactly that long.
    const RESEEN_BUDGET_MS = 2500;
    const markerT0 = Date.now();
    const bSeesAAgain = await pollPage(pageB, (m) => {
        const near = window.__SWAYTRACE_AGENT__.getRemotePlayers()
            .some((r) => Math.hypot(r.x - m.x, r.y - m.y) < 30);
        return near ? true : null;
    }, RESEEN_BUDGET_MS, marker);
    const reseenMs = Date.now() - markerT0;
    const n4Pass = !!sawDisconnect && !!cameBack && reconnectMs < 5000
        && roomAfterDrop === roomBeforeDrop && !!bSeesAAgain;

    // ---- N7 (E52.4): the delay tracks the MEASURED cadence:
    // delay == clamp(2 × p90 gap, 60, 200). Machine-independent — the
    // harness's CPU contention often drops the send cadence to ~20 Hz,
    // so an absolute "< 100 ms" would flake; with a real 30 Hz link the
    // same rule yields ~66 ms (see AdaptiveInterpDelay unit tests). ----
    const interpDelayA = diagA.interpDelayMs;
    const dbg = diagA.interpDebug;
    const expectedDelay = dbg?.p90GapMs != null
        ? Math.min(200, Math.max(60, Math.round(2 * dbg.p90GapMs)))
        : null;
    const n7Pass = !!dbg && dbg.gapCount > 30 && expectedDelay !== null
        && interpDelayA === expectedDelay;

    // ---- N8 (E52.4): under simulated jitter the delay adapts UP and
    // remote motion stays continuous (no teleports) while B drives. ----
    await page.evaluate(() => window.__SWAYTRACE_AGENT__.resetMaxRemoteJump());
    await page.evaluate(() => window.__SWAYTRACE_AGENT__.setSnapshotJitterSim(80));
    await pageB.keyboard.down('ArrowUp'); // B drives — real motion to interpolate
    await new Promise(r => setTimeout(r, 4000));
    const jitterDiagA = await page.evaluate(() => window.__SWAYTRACE_AGENT__.getNetDiag());
    await pageB.keyboard.up('ArrowUp');
    await page.evaluate(() => window.__SWAYTRACE_AGENT__.setSnapshotJitterSim(0));
    const n8Pass = jitterDiagA.interpDelayMs > interpDelayA
        && jitterDiagA.maxRemoteJump < 200;

    // ---- N6 (E52.3): host track change reaches the joiner as a push ----
    // Reaction = RoomController state update (≤ 1 s, was worst-case 5 s
    // with polling). The actual track LOAD (fetch + lighting bake) gets
    // a generous separate budget.
    const trackT0 = Date.now();
    await page.evaluate(async (tid) => {
        await window.__SWAYTRACE_AGENT__.setRoomTrack(tid);
    }, TRACK_B);
    const reacted = await pollPage(pageB, (tid) => {
        const d = window.__SWAYTRACE_AGENT__.diagnoseMP();
        return d.roomCurrentTrackId === tid ? true : null;
    }, 3000, TRACK_B, 50);
    const reactionMs = Date.now() - trackT0;
    const loaded = await pollPage(pageB, (tid) =>
        (window.__SWAYTRACE_AGENT__.getCurrentTrackId() === tid ? true : null), 10000, TRACK_B);
    const n6Pass = !!reacted && reactionMs <= 1000 && !!loaded;

    // ---- N9 (E52.5): randomized lifecycle fuzz ----
    // Seeded PRNG so a failure is reproducible from the checklist.
    const FUZZ_SEED = Number(process.env.FUZZ_SEED) || (Date.now() % 100000);
    const FUZZ_CYCLES = 20;
    let prngState = FUZZ_SEED >>> 0;
    const rand = () => {
        // mulberry32
        prngState = (prngState + 0x6D2B79F5) >>> 0;
        let t = prngState;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };

    const errorsA = [], errorsB = [];
    const ERROR_ALLOWLIST = [/Failed to load resource/, /favicon/];
    const collect = (arr) => (msg) => {
        const text = typeof msg === 'string' ? msg : msg.text();
        if (!ERROR_ALLOWLIST.some((re) => re.test(text))) arr.push(text);
    };
    page.on('pageerror', (e) => errorsA.push(`pageerror: ${e.message}`));
    pageB.on('pageerror', (e) => errorsB.push(`pageerror: ${e.message}`));
    page.on('console', (m) => { if (m.type() === 'error') collect(errorsA)(m); });
    pageB.on('console', (m) => { if (m.type() === 'error') collect(errorsB)(m); });

    const settle = (ms) => new Promise(r => setTimeout(r, ms));
    const opsLog = [];
    for (let cycle = 0; cycle < FUZZ_CYCLES; cycle++) {
        const r = rand();
        try {
            if (r < 0.2) {
                opsLog.push('B-leave-rejoin');
                await pageB.evaluate(async () => { await window.__SWAYTRACE_AGENT__.leaveRoom(); });
                await settle(200);
                const rid = await page.evaluate(() => window.__SWAYTRACE_AGENT__.getCurrentRoomId());
                await pageB.evaluate(async (id) => { await window.__SWAYTRACE_AGENT__.joinRoom(id); }, rid);
            } else if (r < 0.35) {
                opsLog.push('A-host-cycle');
                // Host leaves → room closes for everyone → re-host + rejoin.
                await page.evaluate(async () => { await window.__SWAYTRACE_AGENT__.leaveRoom(); });
                await settle(300);
                const rid = await page.evaluate(async () => await window.__SWAYTRACE_AGENT__.hostRoom('Fuzz Room'));
                await pageB.evaluate(async (id) => { await window.__SWAYTRACE_AGENT__.joinRoom(id); }, rid);
            } else if (r < 0.55) {
                const tid = rand() < 0.5 ? TRACK : TRACK_B;
                opsLog.push(`track-${tid}`);
                await page.evaluate(async (t) => { await window.__SWAYTRACE_AGENT__.setRoomTrack(t); }, tid);
            } else if (r < 0.75) {
                const who = rand() < 0.5 ? page : pageB;
                opsLog.push('force-drop');
                await who.evaluate(() => window.__SWAYTRACE_AGENT__.forceDropConnection());
            } else {
                opsLog.push('burst');
                await page.evaluate(() => {
                    const a = window.__SWAYTRACE_AGENT__;
                    const lp = a.game.playerManager.getLocalPlayer();
                    a.queueTestSparkBurst(lp.car.position.x, lp.car.position.y);
                });
            }
        } catch (e) {
            errorsA.push(`fuzz-op-threw(${opsLog[opsLog.length - 1]}): ${e.message}`);
        }
        await settle(250 + rand() * 350);
    }

    // Recovery: both clients must end connected and in the same room.
    const aConnected = await pollPage(page,
        () => (window.__SWAYTRACE_AGENT__.getNetDiag().connected ? true : null), 8000);
    const bConnected = await pollPage(pageB,
        () => (window.__SWAYTRACE_AGENT__.getNetDiag().connected ? true : null), 8000);
    // B may have been orphaned if a host-cycle ran while B was mid-op; re-join defensively.
    const finalRoomA = await page.evaluate(() => window.__SWAYTRACE_AGENT__.getCurrentRoomId());
    await pageB.evaluate(async (id) => {
        const a = window.__SWAYTRACE_AGENT__;
        if (a.getCurrentRoomId() !== id) { try { await a.joinRoom(id); } catch {} }
    }, finalRoomA);
    const sameRoom = await pollPage(pageB, (id) =>
        (window.__SWAYTRACE_AGENT__.getCurrentRoomId() === id ? true : null), 5000, finalRoomA);
    const n9Pass = errorsA.length === 0 && errorsB.length === 0
        && !!aConnected && !!bConnected && !!sameRoom;

    await page.screenshot({ path: path.join(subdir, 'clientA.png') });
    await pageB.screenshot({ path: path.join(subdir, 'clientB.png') });

    const asserts = [
        { id: 'N1-mutual-visibility-2s', pass: n1Pass, detail: { roomId, joined, visibilityMs } },
        { id: 'N2-burst-parity', pass: n2Pass, detail: { burstsAtBBefore, burstsAtBAfter, pollHit: burstArrived } },
        { id: 'N3-perceived-delay-p90', pass: n3Pass, detail: { budgetMs: DELAY_BUDGET_MS, a: diagA.remoteDelay, b: diagB.remoteDelay } },
        { id: 'N4-reconnect-keeps-seat', pass: n4Pass, detail: { sawDisconnect: !!sawDisconnect, reconnectMs, roomBeforeDrop, roomAfterDrop, bSeesAAgain: !!bSeesAAgain, reseenMs } },
        { id: 'N5-join-toast-pushed', pass: !!joinToastOnA, detail: { joinToastOnA: !!joinToastOnA } },
        { id: 'N6-track-push-reaction-1s', pass: n6Pass, detail: { reactionMs, reacted: !!reacted, loaded: !!loaded } },
        { id: 'N7-adaptive-delay-tracks-cadence', pass: n7Pass, detail: { interpDelayMs: interpDelayA, interpDebug: dbg, expectedDelay, oldFixedMs: 100 } },
        { id: 'N8-jitter-adapts-no-teleports', pass: n8Pass, detail: { cleanDelayMs: interpDelayA, jitterDelayMs: jitterDiagA.interpDelayMs, maxRemoteJump: jitterDiagA.maxRemoteJump } },
        { id: 'N9-fuzz-no-errors', pass: n9Pass, detail: { seed: FUZZ_SEED, cycles: FUZZ_CYCLES, opsLog, errorsA, errorsB, aConnected: !!aConnected, bConnected: !!bConnected, sameRoom: !!sameRoom } },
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
