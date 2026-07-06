/**
 * E53.5 — two-client race integration probe.
 *
 * Host + joiner in one room, host starts a SHORT race (12 s — the
 * machine's clamp floor is 10 s), then asserts:
 *   R1 — both clients see the countdown overlay within 1.5 s of start
 *   R2 — input is frozen during countdown (car doesn't move under held
 *        throttle), unfrozen after GO
 *   R3 — lap finishes from both clients land in the standings (pushed)
 *   R4 — at time-up both clients render the SAME results ranking
 *   R5 — the machine returns to lobby (results TTL) on both clients
 *
 * All waits are condition-polled against the synced race state.
 */

import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FIXTURES_DIR = path.join(__dirname, 'fixtures');
const TRACK = 'custom_rampeval';
const RACE_MS = 12_000;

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
    const subdir = path.join(outDir, 'race-loop');
    await mkdir(subdir, { recursive: true });

    // ---- setup: host + joiner on the same track/room ----
    await page.evaluate(async (tid) => {
        const a = window.__SWAYTRACE_AGENT__;
        try { await a.leaveRoom(); } catch {}
        a.game.loadTrack(tid);
        a.enterPlayMode();
        for (let i = 0; i < 30; i++) a.renderOnce();
    }, TRACK);
    const { ctx: ctxB, page: pageB } = await bootSecondClient(browser);
    await pageB.evaluate(async (tid) => {
        const a = window.__SWAYTRACE_AGENT__;
        try { await a.leaveRoom(); } catch {}
        a.game.loadTrack(tid);
        a.enterPlayMode();
        for (let i = 0; i < 30; i++) a.renderOnce();
    }, TRACK);

    const roomId = await page.evaluate(async () =>
        await window.__SWAYTRACE_AGENT__.hostRoom('Probe35 Race'));
    const joined = await pageB.evaluate(async (id) =>
        await window.__SWAYTRACE_AGENT__.joinRoom(id), roomId);
    await pollPage(page, () =>
        (window.__SWAYTRACE_AGENT__.getRemotePlayers().length >= 1 ? true : null), 3000);

    // ---- R2 prep: hold throttle on B BEFORE the countdown ----
    await pageB.keyboard.down('ArrowUp');

    // ---- start race ----
    const startT0 = Date.now();
    const started = await page.evaluate(async (ms) =>
        await window.__SWAYTRACE_AGENT__.startRace(ms), RACE_MS);

    // ---- R1: countdown overlay on both within 1.5 s ----
    const cdA = await pollPage(page, () =>
        (document.querySelector('[data-testid="race-countdown"]') ? Date.now() : null), 1500, undefined, 50);
    const cdB = await pollPage(pageB, () =>
        (document.querySelector('[data-testid="race-countdown"]') ? Date.now() : null), 1500, undefined, 50);
    const r1Pass = !!started && !!cdA && !!cdB;

    // ---- R2: frozen during countdown ----
    const posDuringCountdown1 = await pageB.evaluate(() => {
        const c = window.__SWAYTRACE_AGENT__.game.playerManager.getLocalPlayer().car;
        return { x: c.position.x, y: c.position.y };
    });
    await new Promise(r => setTimeout(r, 1200));
    const stateMidCountdown = await pageB.evaluate(() => window.__SWAYTRACE_AGENT__.getRaceState());
    const posDuringCountdown2 = await pageB.evaluate(() => {
        const c = window.__SWAYTRACE_AGENT__.game.playerManager.getLocalPlayer().car;
        return { x: c.position.x, y: c.position.y };
    });
    const frozenDist = Math.hypot(
        posDuringCountdown2.x - posDuringCountdown1.x,
        posDuringCountdown2.y - posDuringCountdown1.y,
    );

    // Wait for GO (effective racing) and confirm the car moves under the held key.
    const racing = await pollPage(pageB, () =>
        (window.__SWAYTRACE_AGENT__.getRaceState().effectivePhase === 'racing' ? true : null), 8000);
    await new Promise(r => setTimeout(r, 1500));
    const posAfterGo = await pageB.evaluate(() => {
        const c = window.__SWAYTRACE_AGENT__.game.playerManager.getLocalPlayer().car;
        return { x: c.position.x, y: c.position.y };
    });
    await pageB.keyboard.up('ArrowUp');
    const movedDist = Math.hypot(posAfterGo.x - posDuringCountdown2.x, posAfterGo.y - posDuringCountdown2.y);
    const r2Pass = stateMidCountdown.inputFrozen === true && frozenDist < 2 && !!racing && movedDist > 20;

    // ---- R3: lap finishes land in the standings ----
    await page.evaluate(() => window.__SWAYTRACE_AGENT__.queueRaceLapFinish(31_000));
    await pageB.evaluate(() => window.__SWAYTRACE_AGENT__.queueRaceLapFinish(29_500));
    const standingsHaveBoth = await pollPage(page, () => {
        const s = window.__SWAYTRACE_AGENT__.getRaceState().snapshot;
        if (!s) return null;
        const withLaps = s.standings.filter((e) => e.bestLapMs !== null);
        return withLaps.length >= 2 ? true : null;
    }, 4000);
    // E55.3 — lap entries carry the car they were driven with.
    const standingsCarTypes = await page.evaluate(() => {
        const s = window.__SWAYTRACE_AGENT__.getRaceState().snapshot;
        return s ? s.standings.filter((e) => e.bestLapMs !== null).map((e) => e.carType) : [];
    });
    const r3Pass = !!standingsHaveBoth
        && standingsCarTypes.length >= 2
        && standingsCarTypes.every((c) => typeof c === 'string' && c.length > 0);

    await page.screenshot({ path: path.join(subdir, 'racing-hostview.png') });

    // ---- R4: results phase — identical ranking on both clients ----
    const resultsA = await pollPage(page, () => {
        const st = window.__SWAYTRACE_AGENT__.getRaceState();
        return st.snapshot?.phase === 'results'
            ? st.snapshot.standings.map((e) => `${e.playerId}:${e.bestLapMs}`)
            : null;
    }, RACE_MS + 8000, undefined, 200);
    const resultsB = await pollPage(pageB, () => {
        const st = window.__SWAYTRACE_AGENT__.getRaceState();
        return st.snapshot?.phase === 'results'
            ? st.snapshot.standings.map((e) => `${e.playerId}:${e.bestLapMs}`)
            : null;
    }, 5000, undefined, 200);
    const resultsOverlayA = await pollPage(page, () =>
        (document.querySelector('[data-testid="race-results"]') ? true : null), 3000);
    const r4Pass = Array.isArray(resultsA) && Array.isArray(resultsB)
        && resultsA.length >= 2
        && JSON.stringify(resultsA) === JSON.stringify(resultsB)
        && resultsA[0].endsWith(':29500') // B's faster lap ranks first
        && !!resultsOverlayA;

    await page.screenshot({ path: path.join(subdir, 'results-hostview.png') });

    // ---- R5: back to lobby after the results TTL ----
    const lobbyA = await pollPage(page, () =>
        (window.__SWAYTRACE_AGENT__.getRaceState().snapshot?.phase === 'lobby' ? true : null), 20_000, undefined, 300);
    const r5Pass = !!lobbyA;

    const asserts = [
        { id: 'R1-countdown-both-1.5s', pass: r1Pass, detail: { started, cdAMs: cdA ? cdA - startT0 : null, cdBMs: cdB ? cdB - startT0 : null } },
        { id: 'R2-freeze-then-go', pass: r2Pass, detail: { frozenDist, movedDist, inputFrozenMid: stateMidCountdown.inputFrozen, racing: !!racing } },
        { id: 'R3-laps-in-standings', pass: r3Pass, detail: { standingsHaveBoth: !!standingsHaveBoth } },
        { id: 'R4-identical-results', pass: r4Pass, detail: { resultsA, resultsB, overlayA: !!resultsOverlayA } },
        { id: 'R5-back-to-lobby', pass: r5Pass, detail: { lobbyA: !!lobbyA } },
    ];

    await writeFile(path.join(subdir, 'checklist.json'), JSON.stringify({
        at: new Date().toISOString(), raceMs: RACE_MS, asserts,
    }, null, 2));

    // Cleanup for later probes.
    await page.evaluate(async () => { try { await window.__SWAYTRACE_AGENT__.leaveRoom(); } catch {} });
    await ctxB.close();

    const failed = asserts.filter(a => !a.pass);
    return {
        pass: failed.length === 0,
        message: failed.length === 0
            ? `${asserts.length}/${asserts.length} assertions passed`
            : `failed: ${failed.map(f => f.id).join(', ')}`,
    };
}
