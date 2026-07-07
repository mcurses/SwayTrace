/**
 * E57 — MainMenu integration + end-state screenshots for the user
 * review round (saved under agent-docs/visual-probes/ui-consolidation/).
 *
 *   M1 — lean landing: no menu on load, instant drive intact; the old
 *        gear popover + standalone session popover are gone; the
 *        RoomBadge corner affordance exists
 *   M2 — Esc toggles the menu (Play tab default) and Esc closes it
 *   M3 — all sections work: Play hosts a room from inside the menu;
 *        Tracks shows the manager content; Garage shows car cards with
 *        stat bars and renames the player
 *   M4 — legacy deep link: ui:openTrackManager lands on the Tracks tab
 *   M5 — editor button present on desktop and enters the editor
 *
 * Screenshots: landing, menu-play, menu-tracks, menu-garage.
 */

import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
// M6 additionally boots a TOUCH context (hamburger + fullscreen menu).

async function pollPage(page, fn, timeoutMs, arg = undefined, intervalMs = 100) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
        const v = await page.evaluate(fn, arg);
        if (v) return v;
        await new Promise(r => setTimeout(r, intervalMs));
    }
    return null;
}

/** JS-dispatch click by testid — robust against the menu's 1s re-render. */
async function jsClick(page, testid, timeoutMs = 4000) {
    return pollPage(page, (id) => {
        const el = document.querySelector(`[data-testid="${id}"]`);
        if (!el) return null;
        el.click();
        return true;
    }, timeoutMs, testid, 150);
}

export async function run({ page, outDir, browser }) {
    const subdir = path.join(outDir, 'ui-consolidation');
    await mkdir(subdir, { recursive: true });

    // Make sure we're in play mode with the menu closed.
    await page.evaluate(async () => {
        const a = window.__SWAYTRACE_AGENT__;
        try { await a.leaveRoom(); } catch {}
        a.enterPlayMode();
        for (let i = 0; i < 10; i++) a.renderOnce();
    });
    // Close a menu a previous probe may have left open.
    await page.evaluate(() => {
        if (document.querySelector('[data-testid="main-menu"]')) {
            window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
        }
    });

    // ---- M1: lean landing ----
    const landing = await page.evaluate(() => ({
        menuOpen: !!document.querySelector('[data-testid="main-menu"]'),
        gearGone: !document.querySelector('[aria-label="Open player settings"]'),
        oldSessionPopoverGone: !document.querySelector('[data-testid="session-panel"]'),
        roomBadge: !!document.querySelector('[data-testid="room-badge"]'),
        canvas: !!document.querySelector('#sketch-holder canvas, canvas'),
    }));
    const m1Pass = !landing.menuOpen && landing.gearGone
        && landing.oldSessionPopoverGone && landing.roomBadge && landing.canvas;
    await page.screenshot({ path: path.join(subdir, 'landing-desktop.png') });

    // ---- M2: Esc toggles ----
    await page.keyboard.press('Escape');
    const menuOpened = await pollPage(page, () =>
        (document.querySelector('[data-testid="main-menu"]') ? true : null), 2000);
    const playTabActive = await page.evaluate(() =>
        !!document.querySelector('[data-testid="menu-tab-play"][data-active="true"], [data-testid="menu-tab-play"][aria-selected="true"]'));
    await page.screenshot({ path: path.join(subdir, 'menu-play.png') });
    await page.keyboard.press('Escape');
    const menuClosed = await pollPage(page, () =>
        (!document.querySelector('[data-testid="main-menu"]') ? true : null), 2000);
    const m2Pass = !!menuOpened && playTabActive && !!menuClosed;

    // ---- M3: sections work ----
    // Open deterministically via the event (Escape can race a mid-close
    // menu); use JS-dispatch clicks/fills — the menu re-renders on the
    // 1s room poll + thumbnail loads, so Playwright auto-wait hangs.
    await page.evaluate(() => window.__SWAYTRACE_AGENT__.game.eventBus.emit('ui:openMenu', { tab: 'play' }));
    await pollPage(page, () => (document.querySelector('[data-testid="main-menu"]') ? true : null), 2000);

    // Play: one-click host from inside the menu (name optional now).
    await jsClick(page, 'host-button');
    const hosted = await pollPage(page, () =>
        (window.__SWAYTRACE_AGENT__.isRoomHost() ? true : null), 4000);

    // Tracks: manager content renders.
    await jsClick(page, 'menu-tab-tracks');
    const tracksShown = await pollPage(page, () =>
        (document.querySelector('[data-testid="main-menu"] input[placeholder="Search tracks..."]') ? true : null), 4000);
    await page.screenshot({ path: path.join(subdir, 'menu-tracks.png') });

    // Garage: car cards + rename.
    await jsClick(page, 'menu-tab-garage');
    const garageShown = await pollPage(page, () =>
        (document.querySelectorAll('[data-testid^="car-card-"]').length >= 2 ? true : null), 4000);
    await page.evaluate(() => {
        const el = document.querySelector('[data-testid="garage-section"] input[maxlength="8"]');
        const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
        setter.call(el, 'MenuName');
        el.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const renamed = await pollPage(page, () => {
        const lp = window.__SWAYTRACE_AGENT__.game.playerManager.getLocalPlayer();
        return lp?.name === 'MenuName' ? true : null;
    }, 3000);
    await page.screenshot({ path: path.join(subdir, 'menu-garage.png') });
    const m3Pass = !!hosted && !!tracksShown && !!garageShown && !!renamed;

    // Cleanup room + close menu.
    await page.evaluate(async () => { try { await window.__SWAYTRACE_AGENT__.leaveRoom(); } catch {} });
    await page.keyboard.press('Escape');

    // ---- M4: legacy deep link lands on Tracks ----
    await page.evaluate(() => {
        window.__SWAYTRACE_AGENT__.game.eventBus.emit('ui:openTrackManager', { source: 'probe' });
    });
    const deepLink = await pollPage(page, () =>
        (document.querySelector('[data-testid="menu-tab-tracks"][data-active="true"], [data-testid="menu-tab-tracks"][aria-selected="true"]')
            ? true : null), 2000);
    await page.keyboard.press('Escape');
    const m4Pass = !!deepLink;

    // ---- M5: editor button enters the editor ----
    await page.keyboard.press('Escape');
    await pollPage(page, () => (document.querySelector('[data-testid="main-menu"]') ? true : null), 2000);
    await jsClick(page, 'menu-open-editor');
    const editorEntered = await pollPage(page, () =>
        (window.__SWAYTRACE_AGENT__.isInBuildMode() ? true : null), 4000);
    // Esc must NOT reopen the menu while in the editor.
    await page.keyboard.press('Escape');
    await new Promise(r => setTimeout(r, 300));
    const menuStaysClosedInEditor = await page.evaluate(() =>
        !document.querySelector('[data-testid="main-menu"]'));
    await page.evaluate(() => { window.__SWAYTRACE_AGENT__.enterPlayMode(); });
    const m5Pass = !!editorEntered && menuStaysClosedInEditor;

    // ---- M6: mobile parity — hamburger opens the fullscreen menu ----
    let m6Pass = false;
    let mobileDetail = {};
    if (browser) {
        // Landscape: the game locks to landscape on touch; in portrait
        // the PortraitHint overlay (pointer-events auto) covers the UI.
        const ctxM = await browser.newContext({
            viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true,
        });
        const pageM = await ctxM.newPage();
        await pageM.goto('http://localhost:9000', { waitUntil: 'load' });
        await pageM.waitForFunction(
            () => !!(window.__SWAYTRACE_AGENT__?.game?.playerManager?.getLocalPlayer?.()),
            null, { timeout: 30000 },
        );
        const hamburger = await pageM.evaluate(() =>
            !!document.querySelector('[data-testid="menu-button"]'));
        await pageM.screenshot({ path: path.join(subdir, 'landing-mobile.png') });
        if (hamburger) {
            await pageM.tap('[data-testid="menu-button"]');
            const opened = await pollPage(pageM, () =>
                (document.querySelector('[data-testid="main-menu"]') ? true : null), 3000);
            const editorHidden = await pageM.evaluate(() =>
                !document.querySelector('[data-testid="menu-open-editor"]'));
            await pageM.screenshot({ path: path.join(subdir, 'menu-mobile.png') });
            mobileDetail = { hamburger, opened: !!opened, editorHidden };
            m6Pass = !!opened && editorHidden;
        } else {
            mobileDetail = { hamburger };
        }
        await ctxM.close();
    }

    const asserts = [
        { id: 'M1-lean-landing', pass: m1Pass, detail: landing },
        { id: 'M2-esc-toggles', pass: m2Pass, detail: { menuOpened: !!menuOpened, playTabActive, menuClosed: !!menuClosed } },
        { id: 'M3-sections-work', pass: m3Pass, detail: { hosted: !!hosted, tracksShown: !!tracksShown, garageShown: !!garageShown, renamed: !!renamed } },
        { id: 'M4-deep-link-tracks', pass: m4Pass, detail: { deepLink: !!deepLink } },
        { id: 'M5-editor-button', pass: m5Pass, detail: { editorEntered: !!editorEntered, menuStaysClosedInEditor } },
        { id: 'M6-mobile-hamburger-menu', pass: m6Pass, detail: mobileDetail },
    ];

    await writeFile(path.join(subdir, 'checklist.json'), JSON.stringify({
        at: new Date().toISOString(), asserts,
    }, null, 2));

    const failed = asserts.filter(a => !a.pass);
    return {
        pass: failed.length === 0,
        message: failed.length === 0
            ? `${asserts.length}/${asserts.length} assertions passed`
            : `failed: ${failed.map(f => f.id).join(', ')}`,
    };
}
