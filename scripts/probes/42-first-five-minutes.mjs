/**
 * E61 — the first five minutes of a stranger, through the real UI.
 *
 *   F1 — first visit: the controls card is up with the real keys, the
 *        corner button says Menu; the first drive key removes the card
 *        and it stays away after a reload
 *   F2 — no game server at all: the car still drives and the page says
 *        it is offline
 *   F3 — the connection drops mid-drive: the car keeps moving, the
 *        offline notice shows, and it clears when the server is back
 *   F4 — the lap prompt, a lap result and a best lap, desktop and phone
 *   F5 — multiplayer says what happened: a failed join gives the reason,
 *        hosting on an unshared track asks first, the invite copy is
 *        confirmed (or the link is offered), and an unreachable server
 *        is not shown as an empty list
 *   F6 — on a phone the steering stick is drawn before the first touch
 *
 * Screenshots land in agent-docs/visual-probes/first-five-minutes/.
 */

import { mkdir } from 'node:fs/promises';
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

const ready = (page) => page.waitForFunction(
    () => !!(window.__SWAYTRACE_AGENT__?.game?.playerManager?.getLocalPlayer?.()),
    null, { timeout: 90000 },
);

const carPos = (page) => page.evaluate(() => {
    const c = window.__SWAYTRACE_AGENT__.game.playerManager.getLocalPlayer().car;
    return { x: c.position.x, y: c.position.y };
});

async function drivesOn(page, key = 'ArrowUp', minDist = 30, timeoutMs = 4000) {
    const start = await carPos(page);
    await page.keyboard.down(key);
    const moved = await pollPage(page, (s) => {
        const c = window.__SWAYTRACE_AGENT__.game.playerManager.getLocalPlayer().car;
        return Math.hypot(c.position.x - s.x, c.position.y - s.y) > s.min ? true : null;
    }, timeoutMs, { ...start, min: minDist }, 50);
    await page.keyboard.up(key);
    return !!moved;
}

const has = (page, testid) => page.evaluate(
    (id) => !!document.querySelector(`[data-testid="${id}"]`), testid);
const textOf = (page, testid) => page.evaluate(
    (id) => document.querySelector(`[data-testid="${id}"]`)?.textContent ?? null, testid);

export async function run({ outDir, browser }) {
    if (!browser) return { pass: false, message: 'browser handle missing' };
    const subdir = path.join(outDir, 'first-five-minutes');
    await mkdir(subdir, { recursive: true });
    const viewport = { width: 1600, height: 900 };
    const notes = [];
    const check = (name, ok, detail = '') => {
        notes.push(`${ok ? 'ok ' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`);
        return ok;
    };
    let pass = true;

    // ---- F1: first visit ----
    {
        const ctx = await browser.newContext({ viewport });
        const page = await ctx.newPage();
        await page.goto('http://localhost:9000', { waitUntil: 'domcontentloaded' });
        await ready(page);
        const title = await page.title();
        pass = check('F1 page title is SwayTrace', title === 'SwayTrace', title) && pass;
        const cardText = await pollPage(page, () =>
            document.querySelector('[data-testid="controls-card"]')?.textContent ?? null, 5000);
        pass = check('F1 controls card shows on first visit', !!cardText) && pass;
        pass = check('F1 card names the real keys', !!cardText && cardText.includes('←') && cardText.includes('Space')) && pass;
        const badge = await textOf(page, 'room-badge');
        pass = check('F1 corner button says Menu', !!badge && badge.includes('Menu'), badge ?? 'missing') && pass;
        await page.screenshot({ path: path.join(subdir, '1-first-visit.png') });

        const goal = await textOf(page, 'lap-goal-prompt');
        pass = check('F1 a prompt says what to do before the first lap', !!goal && /start line/i.test(goal), goal ?? 'missing') && pass;

        const moved = await drivesOn(page);
        pass = check('F1 car drives with the card up', moved) && pass;
        const gone = await pollPage(page, () =>
            (document.querySelector('[data-testid="controls-card"]') ? null : true), 2000);
        pass = check('F1 first drive key removes the card', !!gone) && pass;

        await page.reload({ waitUntil: 'domcontentloaded' });
        await ready(page);
        await new Promise(r => setTimeout(r, 800));
        pass = check('F1 card stays away after reload', !(await has(page, 'controls-card'))) && pass;

        // Reopen from the menu.
        await page.evaluate(() => window.__SWAYTRACE_AGENT__.game.eventBus.emit('ui:openMenu', { tab: 'play' }));
        await pollPage(page, () => (document.querySelector('[data-testid="menu-show-controls"]') ? true : null), 3000);
        await page.evaluate(() => document.querySelector('[data-testid="menu-show-controls"]')?.click());
        const back = await pollPage(page, () =>
            (document.querySelector('[data-testid="controls-card"]') ? true : null), 2000);
        pass = check('F1 menu Controls button brings the card back', !!back) && pass;
        await ctx.close();
    }

    // ---- F2: no game server at all ----
    {
        const ctx = await browser.newContext({ viewport });
        await ctx.route(/^https?:\/\/localhost:3000\//, (route) => route.abort('connectionrefused'));
        if (typeof ctx.routeWebSocket === 'function') {
            await ctx.routeWebSocket(/localhost:3000/, (ws) => ws.close());
        }
        const page = await ctx.newPage();
        await page.goto('http://localhost:9000', { waitUntil: 'domcontentloaded' });
        await ready(page);
        const connected = await page.evaluate(() => window.__SWAYTRACE_AGENT__.game.net.connected);
        pass = check('F2 there really is no connection', connected === false) && pass;
        const moved = await drivesOn(page);
        pass = check('F2 car drives with no server', moved) && pass;
        const notice = await pollPage(page, () =>
            document.querySelector('[data-testid="connection-status"]')?.textContent ?? null, 8000);
        pass = check('F2 the page says it is offline', !!notice && /offline/i.test(notice), notice ?? 'no notice') && pass;
        await page.screenshot({ path: path.join(subdir, '2-no-server.png') });
        await ctx.close();
    }

    // ---- F3: the connection drops mid-drive ----
    {
        const ctx = await browser.newContext({ viewport });
        const page = await ctx.newPage();
        await page.goto('http://localhost:9000', { waitUntil: 'domcontentloaded' });
        await ready(page);
        const up = await pollPage(page, () => (window.__SWAYTRACE_AGENT__.game.net.connected ? true : null), 10000);
        pass = check('F3 connected at the start', !!up) && pass;
        await drivesOn(page);

        await ctx.setOffline(true);
        await page.evaluate(() => window.__SWAYTRACE_AGENT__.game.net.forceDropConnection());
        const down = await pollPage(page, () => (window.__SWAYTRACE_AGENT__.game.net.connected ? null : true), 5000);
        pass = check('F3 the connection is down', !!down) && pass;
        const moved = await drivesOn(page, 'ArrowUp', 60);
        pass = check('F3 car keeps driving while offline', moved) && pass;
        const notice = await pollPage(page, () =>
            document.querySelector('[data-testid="connection-status"]')?.textContent ?? null, 5000);
        pass = check('F3 offline notice shows', !!notice && /offline/i.test(notice), notice ?? 'no notice') && pass;
        await page.screenshot({ path: path.join(subdir, '3-dropped-mid-drive.png') });

        await ctx.setOffline(false);
        const cleared = await pollPage(page, () =>
            (document.querySelector('[data-testid="connection-status"]') ? null : true), 40000, undefined, 250);
        pass = check('F3 notice clears when the server is back', !!cleared) && pass;
        await ctx.close();
    }

    // ---- F4: what a finished lap looks like (desktop and phone) ----
    // The lap itself is announced on the game's own event bus here; that
    // the loop announces real laps is covered by the jest suite.
    for (const [name, opts] of [
        ['desktop', { viewport }],
        ['phone', { viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true }],
    ]) {
        const ctx = await browser.newContext(opts);
        const page = await ctx.newPage();
        await page.goto('http://localhost:9000', { waitUntil: 'domcontentloaded' });
        await ready(page);
        await page.evaluate(() => {
            try { localStorage.setItem('swaytrace.controlsSeen.v1', '1'); } catch { /* ignore */ }
        });
        await page.reload({ waitUntil: 'domcontentloaded' });
        await ready(page);
        await new Promise(r => setTimeout(r, 600));
        const prompt = await textOf(page, 'lap-goal-prompt');
        pass = check(`F4 ${name}: prompt before the first lap`, !!prompt, prompt ?? 'missing') && pass;
        if (name === 'phone') {
            const rest = await page.evaluate(() => {
                const el = document.querySelector('[data-testid="joy-rest"]');
                if (!el) return null;
                const r = el.getBoundingClientRect();
                return { text: el.textContent, right: r.left > window.innerWidth / 2, visible: r.width > 0 && r.bottom <= window.innerHeight };
            });
            pass = check('F6 phone: the steering stick is drawn before any touch',
                !!rest && rest.right && rest.visible && /steer/i.test(rest.text ?? ''), JSON.stringify(rest)) && pass;
        }
        await page.screenshot({ path: path.join(subdir, `4-${name}-prompt.png`) });

        await page.evaluate(() => window.__SWAYTRACE_AGENT__.game.eventBus.emit(
            'lap:finished', { lapMs: 62250, prevBestMs: 61500 }));
        const slower = await pollPage(page, () =>
            document.querySelector('[data-testid="lap-result"]')?.textContent ?? null, 2000);
        pass = check(`F4 ${name}: a lap shows its time and the gap to the best`,
            !!slower && slower.includes('1:02.250') && slower.includes('+0.750'), slower ?? 'missing') && pass;
        await page.screenshot({ path: path.join(subdir, `4-${name}-lap.png`) });

        await page.evaluate(() => window.__SWAYTRACE_AGENT__.game.eventBus.emit(
            'lap:finished', { lapMs: 60000, prevBestMs: 61500 }));
        const best = await pollPage(page, () => {
            const el = document.querySelector('[data-testid="lap-result"]');
            return el?.getAttribute('data-best') === 'true' ? el.textContent : null;
        }, 2000);
        pass = check(`F4 ${name}: a best lap is marked as one`, !!best && /new best lap/i.test(best), best ?? 'missing') && pass;
        await new Promise(r => setTimeout(r, 700));
        await page.screenshot({ path: path.join(subdir, `4-${name}-best-lap.png`) });
        const goneAgain = await pollPage(page, () =>
            (document.querySelector('[data-testid="lap-result"]') ? null : true), 6000);
        pass = check(`F4 ${name}: the result leaves on its own`, !!goneAgain) && pass;
        await ctx.close();
    }

    // ---- F5: multiplayer says what happened ----
    const openMenu = async (page) => {
        await page.click('[data-testid="room-badge"]');
        await pollPage(page, () => (document.querySelector('[data-testid="main-menu"]') ? true : null), 4000);
    };
    const seenControls = async (page) => {
        await page.evaluate(() => {
            try { localStorage.setItem('swaytrace.controlsSeen.v1', '1'); } catch { /* ignore */ }
        });
        await page.reload({ waitUntil: 'domcontentloaded' });
        await ready(page);
    };
    {
        const ctx = await browser.newContext({ viewport, permissions: ['clipboard-read', 'clipboard-write'] });
        const page = await ctx.newPage();
        const publishCalls = [];
        page.on('request', (req) => {
            if (req.method() === 'POST' && /\/tracks(\?|$)/.test(req.url())) publishCalls.push(req.url());
        });
        await page.goto('http://localhost:9000', { waitUntil: 'domcontentloaded' });
        await ready(page);
        await seenControls(page);
        await openMenu(page);

        // A room id nobody has: the reason is said.
        await page.fill('[data-testid="session-panel"] input[placeholder="Room id"]', 'nosuchroom1');
        await page.click('[data-testid="session-panel"] button:has-text("Join")');
        const joinErr = await pollPage(page, () =>
            document.querySelector('[data-testid="session-error"]')?.textContent ?? null, 5000);
        pass = check('F5 a failed join says why', !!joinErr && /no longer exists/i.test(joinErr), joinErr ?? 'missing') && pass;
        await page.screenshot({ path: path.join(subdir, '5-join-failed.png') });

        // Hosting on a track that only exists in this browser, signed out.
        await page.evaluate(() => {
            window.__SWAYTRACE_AGENT__.game.trackLifecycle.localTrackToPublish = () => ({ name: 'My Loop' });
        });
        await page.click('[data-testid="host-button"]');
        const question = await pollPage(page, () =>
            document.querySelector('[data-testid="publish-question"]')?.textContent ?? null, 3000);
        pass = check('F5 hosting on an unshared track asks first and says sign-in is needed',
            !!question && /sign in/i.test(question) && question.includes('My Loop'), question ?? 'missing') && pass;
        const noRoomYet = !(await has(page, 'copy-invite'));
        pass = check('F5 no room is created before the answer', noRoomYet) && pass;
        await page.screenshot({ path: path.join(subdir, '5-share-question.png') });
        await page.click('[data-testid="publish-question-confirm"]');
        const hosted = await pollPage(page, () =>
            (document.querySelector('[data-testid="copy-invite"]') ? true : null), 8000);
        pass = check('F5 "Host without sharing" hosts the room', !!hosted) && pass;
        pass = check('F5 nothing was published without sign-in', publishCalls.length === 0, `${publishCalls.length} upload calls`) && pass;

        // Invite: confirmed when copied, link shown either way.
        await page.click('[data-testid="copy-invite"]');
        const copied = await pollPage(page, () =>
            document.querySelector('[data-testid="invite-status"]')?.textContent ?? null, 3000);
        const link = await page.evaluate(() => document.querySelector('[data-testid="invite-link"]')?.value ?? null);
        pass = check('F5 invite copy is confirmed', !!copied && /copied/i.test(copied), copied ?? 'missing') && pass;
        pass = check('F5 the invite link is shown', !!link && /\?room=/.test(link), link ?? 'missing') && pass;
        await page.screenshot({ path: path.join(subdir, '5-invite-copied.png') });
        await page.evaluate(() => {
            Object.defineProperty(navigator, 'clipboard', {
                configurable: true,
                value: { writeText: () => Promise.reject(new Error('denied')) },
            });
        });
        await page.click('[data-testid="copy-invite"]');
        const manual = await pollPage(page, () => {
            const t = document.querySelector('[data-testid="invite-status"]')?.textContent ?? '';
            return /copy this link/i.test(t) ? t : null;
        }, 3000);
        pass = check('F5 without a clipboard the link is offered to copy by hand', !!manual) && pass;
        await page.screenshot({ path: path.join(subdir, '5-invite-manual.png') });
        await page.evaluate(async () => { try { await window.__SWAYTRACE_AGENT__.leaveRoom(); } catch { /* ignore */ } });
        await ctx.close();
    }
    {
        // The track server cannot be reached: the browser says so.
        const ctx = await browser.newContext({ viewport });
        await ctx.route(/^https?:\/\/localhost:3000\/(tracks|rooms)(\?|$)/, (route) => route.abort());
        const page = await ctx.newPage();
        await page.goto('http://localhost:9000', { waitUntil: 'domcontentloaded' });
        await ready(page);
        await seenControls(page);
        await openMenu(page);
        const roomsErr = await pollPage(page, () =>
            document.querySelector('[data-testid="rooms-error"]')?.textContent ?? null, 6000);
        pass = check('F5 an unreachable server is not "no public rooms"',
            !!roomsErr && /can't reach the game server/i.test(roomsErr), roomsErr ?? 'missing') && pass;
        await page.click('[data-testid="menu-tab-tracks"]');
        await page.click('[data-testid="main-menu"] button:has-text("Browse server")');
        const trackErr = await pollPage(page, () =>
            document.querySelector('[data-testid="community-error"]')?.textContent ?? null, 6000);
        const emptyClaim = await has(page, 'community-empty');
        pass = check('F5 the track browser says the server is unreachable',
            !!trackErr && /can't reach the track server/i.test(trackErr) && !emptyClaim, trackErr ?? 'missing') && pass;
        await page.screenshot({ path: path.join(subdir, '5-track-server-unreachable.png') });
        await ctx.close();
    }

    return { pass, message: '\n    ' + notes.join('\n    ') };
}
