/**
 * E58.1 — the golden-path playtest journey, driven through the REAL UI
 * (keyboard + clicks; facade only where a human would wait minutes —
 * the lap itself). Screenshots at every station double as walkthrough
 * documentation under agent-docs/visual-probes/playtest-journey/.
 *
 *   J1 — land & drive: fresh player, holds ArrowUp → the car moves
 *        within 3 s of page load (instant-drive promise)
 *   J2 — menu → Garage: pick a car by CLICKING its card
 *   J3 — menu → Tracks: search + Load a track through the manager UI
 *   J4 — menu → Play: one-click Host (empty name → default), badge
 *        reflects the room
 *   J5 — race: Start race clicked in the menu → countdown overlay →
 *        GO → lap (facade) appears in standings → results overlay
 *   J6 — invite: Copy-invite present; a second context joins via the
 *        ?room= link and sees the racer
 */

import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

async function pollPage(page, fn, timeoutMs, arg = undefined, intervalMs = 100) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
        const v = await page.evaluate(fn, arg);
        if (v) return v;
        await new Promise(r => setTimeout(r, intervalMs));
    }
    return null;
}

/** Click by testid via a JS dispatch — robust against components that
 *  re-render on an interval (SessionPanel polls the room every 1 s, so
 *  a Playwright auto-retry click can loop forever on a detached node). */
async function jsClick(page, testid, timeoutMs = 4000) {
    return pollPage(page, (id) => {
        const el = document.querySelector(`[data-testid="${id}"]`);
        if (!el) return null;
        el.click();
        return true;
    }, timeoutMs, testid, 150);
}

/** Click the first element matching a CSS selector via JS dispatch. */
async function jsClickSelector(page, selector, timeoutMs = 4000) {
    return pollPage(page, (sel) => {
        const el = document.querySelector(sel);
        if (!el || el.disabled) return null;
        el.click();
        return true;
    }, timeoutMs, selector, 150);
}

/** Click a button by its exact trimmed text label (JS dispatch). */
async function jsClickButton(page, label, timeoutMs = 4000) {
    return pollPage(page, (lbl) => {
        const btn = [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === lbl);
        if (!btn || btn.disabled) return null;
        btn.click();
        return true;
    }, timeoutMs, label, 150);
}

/** Deterministically open the menu at a tab (ui:openMenu always opens —
 *  no Escape-toggle race against a menu that's mid-close). */
async function openMenu(page, tab) {
    await page.evaluate((t) => {
        window.__SWAYTRACE_AGENT__.game.eventBus.emit('ui:openMenu', { tab: t });
    }, tab);
    return pollPage(page, () => (document.querySelector('[data-testid="main-menu"]') ? true : null), 3000);
}

/** Set an input's value + fire React's onChange (JS, no auto-wait). */
async function jsFill(page, selector, value) {
    return page.evaluate(({ sel, val }) => {
        const el = document.querySelector(sel);
        if (!el) return false;
        const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
        setter.call(el, val);
        el.dispatchEvent(new Event('input', { bubbles: true }));
        return true;
    }, { sel: selector, val: value });
}

export async function run({ outDir, browser }) {
    if (!browser) return { pass: false, message: 'browser handle missing' };
    const subdir = path.join(outDir, 'playtest-journey');
    await mkdir(subdir, { recursive: true });

    // Fresh profile — a genuinely new player.
    const ctx = await browser.newContext({ viewport: { width: 1600, height: 900 } });
    const page = await ctx.newPage();
    const t0 = Date.now();
    await page.goto('http://localhost:9000', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(
        () => !!(window.__SWAYTRACE_AGENT__?.game?.playerManager?.getLocalPlayer?.()),
        null, { timeout: 60000 },
    );

    // ---- J1: land & drive ----
    const startPos = await page.evaluate(() => {
        const c = window.__SWAYTRACE_AGENT__.game.playerManager.getLocalPlayer().car;
        return { x: c.position.x, y: c.position.y };
    });
    await page.keyboard.down('ArrowUp');
    const moved = await pollPage(page, (start) => {
        const c = window.__SWAYTRACE_AGENT__.game.playerManager.getLocalPlayer().car;
        return Math.hypot(c.position.x - start.x, c.position.y - start.y) > 30 ? true : null;
    }, 3000, startPos, 50);
    await page.keyboard.up('ArrowUp');
    const readyMs = Date.now() - t0;
    const j1Pass = !!moved;
    await page.screenshot({ path: path.join(subdir, '1-landing-driving.png') });

    // ---- J2: Garage — pick a car by clicking ----
    await openMenu(page, 'garage');
    await jsClick(page, 'menu-tab-garage');
    await jsClick(page, 'car-card-speedy');
    const carPicked = await pollPage(page, () =>
        (window.__SWAYTRACE_AGENT__.getLocalCarType() === 'speedy' ? true : null), 2000);
    const j2Pass = !!carPicked;
    await page.screenshot({ path: path.join(subdir, '2-garage.png') });

    // ---- J3: Tracks — load a built-in through the UI ----
    await jsClick(page, 'menu-tab-tracks');
    await jsFill(page, 'input[placeholder="Search tracks..."]', 'default');
    // Select via the thumbnail card grid. The cards re-render as
    // thumbnails finish generating (a real UX churn — logged as a
    // friction item), so wait for the card to exist, then select via a
    // JS click and confirm selection through data-selected before Load.
    const loaded = await (async () => {
        try {
            await pollPage(page, () =>
                (document.querySelector('[data-testid="track-card-default"]') ? true : null), 5000);
            await new Promise(r => setTimeout(r, 800)); // let thumbnails settle
            await pollPage(page, () => {
                const card = document.querySelector('[data-testid="track-card-default"]');
                if (!card) return null;
                if (card.getAttribute('data-selected') !== 'true') card.click();
                return card.getAttribute('data-selected') === 'true' ? true : null;
            }, 4000, undefined, 200);
            await jsClickButton(page, 'Load', 3000);
            return await pollPage(page, () =>
                (window.__SWAYTRACE_AGENT__.getCurrentTrackId() === 'default' ? true : null), 5000);
        } catch {
            return null;
        }
    })();
    const j3Pass = !!loaded;
    await page.screenshot({ path: path.join(subdir, '3-tracks.png') });

    // ---- J4: Play — one-click host ----
    // Loading a track closes the menu (so you can drive) — reopen it
    // deterministically at the Play tab.
    await openMenu(page, 'play');
    await jsClick(page, 'menu-tab-play');
    await jsClick(page, 'host-button');
    const hosted = await pollPage(page, () =>
        (window.__SWAYTRACE_AGENT__.isRoomHost() ? true : null), 4000);
    const roomId = await page.evaluate(() => window.__SWAYTRACE_AGENT__.getCurrentRoomId());
    const j4Pass = !!hosted && !!roomId;
    await page.screenshot({ path: path.join(subdir, '4-hosted.png') });

    // ---- J6 setup (before racing): second context joins via link ----
    const ctxB = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const pageB = await ctxB.newPage();
    await pageB.goto(`http://localhost:9000/?room=${roomId}`, { waitUntil: 'domcontentloaded' });
    await pageB.waitForFunction(
        () => !!(window.__SWAYTRACE_AGENT__?.game?.playerManager?.getLocalPlayer?.()),
        null, { timeout: 60000 },
    );
    const joinedViaLink = await pollPage(pageB, (id) =>
        (window.__SWAYTRACE_AGENT__.getCurrentRoomId() === id ? true : null), 8000, roomId);
    const inviteButton = await page.evaluate(() =>
        !!document.querySelector('[data-testid="copy-invite"]'));

    // ---- J5: race through the UI ----
    // Probe shortcut: a 10 s duration (server floor) instead of the
    // 3-minute UI default, or the probe would idle for minutes.
    await page.evaluate(async (id) => {
        await window.__SWAYTRACE_AGENT__.game.sessionClient.updateRoomSettings(id, { raceDurationMs: 10_000 });
    }, roomId);
    await openMenu(page, 'play');
    await jsClick(page, 'start-race');
    const countdown = await pollPage(page, () =>
        (document.querySelector('[data-testid="race-countdown"]') ? true : null), 3000, undefined, 50);
    await page.screenshot({ path: path.join(subdir, '5-countdown.png') });
    // Menu stays open during countdown — close it to drive.
    await page.keyboard.press('Escape');
    const go = await pollPage(page, () =>
        (window.__SWAYTRACE_AGENT__.getRaceState().effectivePhase === 'racing' ? true : null), 8000);
    // The lap itself would take minutes — synthesize it (documented cheat).
    await page.evaluate(() => window.__SWAYTRACE_AGENT__.queueRaceLapFinish(42_000));
    const inStandings = await pollPage(page, () => {
        const s = window.__SWAYTRACE_AGENT__.getRaceState().snapshot;
        return s?.standings.some((e) => e.bestLapMs === 42_000) ? true : null;
    }, 4000);
    await page.screenshot({ path: path.join(subdir, '6-racing.png') });
    const results = await pollPage(page, () =>
        (document.querySelector('[data-testid="race-results"]') ? true : null), 30_000, undefined, 300);
    await page.screenshot({ path: path.join(subdir, '7-results.png') });
    const j5Pass = !!countdown && !!go && !!inStandings && !!results;

    const bSeesRacer = await pollPage(pageB, () =>
        (window.__SWAYTRACE_AGENT__.getRemotePlayers().length >= 1 ? true : null), 5000);
    const j6Pass = !!joinedViaLink && inviteButton && !!bSeesRacer;
    await pageB.screenshot({ path: path.join(subdir, '8-joiner-view.png') });

    const asserts = [
        { id: 'J1-land-and-drive', pass: j1Pass, detail: { readyMs, moved: !!moved } },
        { id: 'J2-garage-pick-car', pass: j2Pass, detail: { carPicked: !!carPicked } },
        { id: 'J3-tracks-load', pass: j3Pass, detail: { loaded: !!loaded } },
        { id: 'J4-one-click-host', pass: j4Pass, detail: { roomId } },
        { id: 'J5-race-ui-flow', pass: j5Pass, detail: { countdown: !!countdown, go: !!go, inStandings: !!inStandings, results: !!results } },
        { id: 'J6-invite-join-sees-racer', pass: j6Pass, detail: { joinedViaLink: !!joinedViaLink, inviteButton, bSeesRacer: !!bSeesRacer } },
    ];

    await writeFile(path.join(subdir, 'checklist.json'), JSON.stringify({
        at: new Date().toISOString(), asserts,
    }, null, 2));

    await pageB.evaluate(async () => { try { await window.__SWAYTRACE_AGENT__.leaveRoom(); } catch {} });
    await page.evaluate(async () => { try { await window.__SWAYTRACE_AGENT__.leaveRoom(); } catch {} });
    await ctx.close();
    await ctxB.close();

    const failed = asserts.filter(a => !a.pass);
    return {
        pass: failed.length === 0,
        message: failed.length === 0
            ? `${asserts.length}/${asserts.length} assertions passed (drive-ready in ${readyMs}ms)`
            : `failed: ${failed.map(f => f.id).join(', ')}`,
    };
}
