/**
 * S64.5 — the look of the game in one pass, in a real browser, plus the
 * keyboard path through the cards. Screenshots land in
 * agent-docs/visual-probes/visual-consistency/ and are meant to be LOOKED
 * at: unit tests cannot say whether a card or a pill looks the same in two
 * places.
 *
 *  V1  first visit: the "How to drive" card is on screen
 *  V2  Esc opens the menu and the card is hidden behind it no more
 *      (S64.4); every menu tab, the track manager and the community list
 *  V3  Tab reaches a track card's play target, it is focused, Enter plays
 *      that track (S64.3)
 *  V4  Tab reaches a car card in the garage, Space picks that car
 *  V5  driving HUD, and a lap result (the lap:finished event is emitted
 *      through the bus, as a finished lap would; driving a full lap would
 *      take minutes)
 *  V6  the editor with a dialog open (Publish, signed out)
 */

import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

const BASE = 'http://localhost:9000';

async function pollPage(page, fn, timeoutMs, arg = undefined, intervalMs = 100) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
        const v = await page.evaluate(fn, arg);
        if (v) return v;
        await new Promise(r => setTimeout(r, intervalMs));
    }
    return null;
}

async function jsClick(page, testid, timeoutMs = 4000) {
    return pollPage(page, (id) => {
        const el = document.querySelector(`[data-testid="${id}"]`);
        if (!el || el.disabled) return null;
        el.click();
        return true;
    }, timeoutMs, testid, 150);
}

const activeTestId = (page) => page.evaluate(() => {
    const el = document.activeElement;
    return el instanceof HTMLElement ? (el.getAttribute('data-testid') ?? `${el.tagName}`) : null;
});

/** Press Tab until the focused element's testid matches `pattern` (a RegExp source) and `accept` holds. */
async function tabTo(page, pattern, accept = () => true, maxTabs = 60) {
    const re = new RegExp(pattern);
    for (let i = 0; i < maxTabs; i++) {
        await page.keyboard.press('Tab');
        const id = await activeTestId(page);
        if (id && re.test(id) && accept(id)) return { id, tabs: i + 1 };
    }
    return null;
}

const menuIsOpen = (page) => page.evaluate(() => !!document.querySelector('[data-testid="main-menu"]'));

/** Open the menu at a tab through the bus, as the menu button and deep links do. */
async function openMenu(page, tab) {
    await page.evaluate((t) => window.__SWAYTRACE_AGENT__.game.eventBus.emit('ui:openMenu', { tab: t }), tab);
    await pollPage(page, () => (document.querySelector('[data-testid="main-menu"]') ? true : null), 3000);
    await page.waitForTimeout(300);
}

async function closeMenu(page) {
    if (!(await menuIsOpen(page))) return;
    await page.keyboard.press('Escape');
    await pollPage(page, () => (!document.querySelector('[data-testid="main-menu"]') ? true : null), 3000);
    await page.waitForTimeout(200);
}

export async function run({ outDir, browser }) {
    if (!browser) return { pass: false, message: 'browser handle missing' };
    const subdir = path.join(outDir, 'visual-consistency');
    await mkdir(subdir, { recursive: true });

    // Fresh profile: the first-visit card shows, nothing stored.
    const ctx = await browser.newContext({ viewport: { width: 1600, height: 900 } });
    const page = await ctx.newPage();
    page.setDefaultTimeout(8000);
    const shot = async (name) => {
        await page.waitForTimeout(400); // Mantine transitions settle
        await page.screenshot({ path: path.join(subdir, `${name}.png`) });
    };
    const pageErrors = [];
    page.on('pageerror', (e) => pageErrors.push(e.message));

    const asserts = [];
    const check = (id, pass, detail) => {
        asserts.push({ id, pass: !!pass, detail });
        console.log(`    ${pass ? '✓' : '✗'} ${id}: ${JSON.stringify(detail)}`);
    };
    const step = async (id, fn) => {
        try { await fn(); } catch (e) {
            check(`${id} (threw)`, false, String(e?.message ?? e).slice(0, 300));
            await shot(`${id}-error`).catch(() => {});
        }
    };

    await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 120000 });
    await page.waitForFunction(
        () => !!(window.__SWAYTRACE_AGENT__?.game?.playerManager?.getLocalPlayer?.()),
        null, { timeout: 90000 },
    );
    await page.waitForTimeout(800);

    // ---- V1 ----
    await step('V1', async () => {
        const card = await pollPage(page, () => (document.querySelector('[data-testid="controls-card"]') ? true : null), 3000);
        await shot('01-first-run-card');
        check('V1 first-visit card is on screen', !!card, { card });
    });

    // ---- V2 ----
    await step('V2', async () => {
        await page.keyboard.press('Escape');
        const menu = await pollPage(page, () => (document.querySelector('[data-testid="main-menu"]') ? true : null), 3000);
        await page.waitForTimeout(300);
        const cardWhileMenu = await page.evaluate(() => !!document.querySelector('[data-testid="controls-card"]'));
        await shot('02-menu-play');
        check('V2 Esc opens the menu', !!menu, { menu });
        check('V2 first-visit card is hidden while the menu is open', !cardWhileMenu, { cardWhileMenu });

        await jsClick(page, 'menu-tab-tracks');
        await pollPage(page, () => (document.querySelector('[data-testid^="track-card-"]') ? true : null), 5000);
        await page.waitForTimeout(800); // thumbnails
        await shot('03-menu-tracks');

        await jsClick(page, 'track-toolbar-browse');
        const listed = await pollPage(page, () => {
            if (document.querySelector('[data-testid="community-card"]')) return 'cards';
            if (document.querySelector('[data-testid="community-report"]')) return 'cards';
            if (document.querySelector('[data-testid="community-empty"]')) return 'empty';
            if (document.querySelector('[data-testid="community-error"]')) return 'error';
            return null;
        }, 8000);
        await shot('04-community-list');
        check('V2 community list shows', !!listed, { listed });
        const communityRole = await page.evaluate(() => {
            const c = document.querySelector('[data-testid="community-card"]');
            return c ? { role: c.getAttribute('role'), tabIndex: c.tabIndex, label: c.getAttribute('aria-label') } : null;
        });
        check('V2 community cards are keyboard buttons', listed !== 'cards' || communityRole?.role === 'button', communityRole);

        await jsClick(page, 'menu-tab-garage');
        await pollPage(page, () => (document.querySelector('[data-testid="garage-section"]') ? true : null), 3000);
        await shot('05-menu-garage');

        await page.keyboard.press('Escape');
        await pollPage(page, () => (!document.querySelector('[data-testid="main-menu"]') ? true : null), 3000);
        await page.waitForTimeout(300);
        const cardBack = await page.evaluate(() => !!document.querySelector('[data-testid="controls-card"]'));
        check('V2 first-visit card comes back when the menu closes', cardBack, { cardBack });
        await jsClick(page, 'controls-card-dismiss');
    });

    // ---- V3: keyboard to a track card ----
    await step('V3', async () => {
        await openMenu(page, 'tracks');
        await pollPage(page, () => (document.querySelector('[data-testid^="track-play-"]') ? true : null), 5000);
        await page.waitForTimeout(600);
        const current = await page.evaluate(() => window.__SWAYTRACE_AGENT__.getCurrentTrackId());
        // Start from the search box, as a keyboard user would after typing a query.
        await page.focus('input[placeholder="Search tracks..."]');
        const reached = await tabTo(page, '^track-play-', (id) => id !== `track-play-${current}`);
        const target = reached ? reached.id.slice('track-play-'.length) : null;
        const focusInfo = await page.evaluate(() => {
            const el = document.activeElement;
            if (!(el instanceof HTMLElement)) return null;
            const cs = getComputedStyle(el);
            return { role: el.getAttribute('role') ?? el.tagName, label: el.getAttribute('aria-label'), outline: `${cs.outlineStyle} ${cs.outlineWidth}` };
        });
        await shot('06-track-card-focused');
        check('V3 Tab reaches a track card and it is focused', !!reached, { reached, focusInfo });
        check('V3 the focused card shows a focus ring', !!focusInfo && focusInfo.outline.startsWith('solid'), focusInfo);
        if (!reached) return;
        await page.keyboard.press('Enter');
        const played = await pollPage(page, (t) => (window.__SWAYTRACE_AGENT__.getCurrentTrackId() === t ? true : null), 5000, target);
        check('V3 Enter on the card plays that track', !!played, { target, current });
    });

    // ---- V4: keyboard to a car card ----
    await step('V4', async () => {
        await openMenu(page, 'garage');
        await pollPage(page, () => (document.querySelector('[data-testid="garage-section"]') ? true : null), 3000);
        const before = await page.evaluate(() => window.__SWAYTRACE_AGENT__.getLocalCarType());
        await page.focus('[data-testid="garage-section"] input');
        const reached = await tabTo(page, '^car-card-', (id) => id !== `car-card-${before}`, 20);
        await shot('07-car-card-focused');
        check('V4 Tab reaches a car card', !!reached, { reached, before });
        if (!reached) return;
        await page.keyboard.press('Space');
        const want = reached.id.slice('car-card-'.length);
        const picked = await pollPage(page, (w) => (window.__SWAYTRACE_AGENT__.getLocalCarType() === w ? true : null), 2000, want);
        await shot('08-car-picked');
        check('V4 Space on a car card picks that car', !!picked, { want });
    });
    await closeMenu(page);

    // ---- V5: HUD while driving, lap result ----
    await step('V5', async () => {
        await page.evaluate(() => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur(); });
        await page.keyboard.down('ArrowUp');
        await page.waitForTimeout(1500);
        await shot('09-hud-driving');
        await page.keyboard.up('ArrowUp');
        await page.evaluate(() => {
            window.__SWAYTRACE_AGENT__.game.eventBus.emit('lap:finished', { lapMs: 61234, prevBestMs: 63010 });
        });
        const shown = await pollPage(page, () => (document.querySelector('[data-testid="lap-result"]') ? true : null), 2000);
        await page.waitForTimeout(500); // the best-lap pop animation
        await page.screenshot({ path: path.join(subdir, '10-lap-result.png') });
        check('V5 a lap result shows', !!shown, { shown });
    });

    // ---- V6: editor with a dialog ----
    await step('V6', async () => {
        await openMenu(page, 'tracks');
        await jsClick(page, 'track-toolbar-new');
        await pollPage(page, () => (document.querySelector('[data-testid="new-track-loop"]') ? true : null), 3000);
        await shot('11-new-track-dialog');
        await page.click('[data-testid="new-track-loop"]');
        await page.click('[data-testid="new-track-create"]');
        const inEditor = await pollPage(page, () => (window.__SWAYTRACE_AGENT__.isInBuildMode() ? true : null), 4000);
        await page.waitForTimeout(600);
        await shot('12-editor');
        await page.click('[data-testid="editor-publish"]');
        const dialog = await pollPage(page, () => (document.querySelector('.mantine-Modal-content') ? true : null), 3000);
        await shot('13-editor-publish-dialog');
        check('V6 editor opens with a dialog', !!inEditor && !!dialog, { inEditor, dialog });
    });

    check('V0 no page errors', pageErrors.length === 0, { pageErrors: pageErrors.slice(0, 5) });

    await writeFile(path.join(subdir, 'checklist.json'), JSON.stringify({ at: new Date().toISOString(), asserts }, null, 2));
    await ctx.close();
    const failed = asserts.filter((a) => !a.pass);
    return {
        pass: failed.length === 0,
        message: failed.length === 0
            ? `${asserts.length}/${asserts.length} assertions passed`
            : `failed: ${failed.map((f) => f.id).join('; ')}`,
    };
}
