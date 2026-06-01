/**
 * E33.7 — visual verification screenshots on cars.puhoy.net.
 * Captures: play-default / play-U / play-L / editor-inspector /
 * editor-track / editor-decor.
 */
import { chromium } from 'playwright';

const URL = 'https://cars.puhoy.net';

async function boot(browser) {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => console.log('pageerror', e.message));
    await page.goto(URL, { waitUntil: 'load' });
    await page.waitForFunction(
        () => !!(window).__SWAYTRACE_AGENT__?.game?.playerManager?.getLocalPlayer?.(),
        null,
        { timeout: 30000 },
    );
    await new Promise((r) => setTimeout(r, 1200));
    return { ctx, page };
}

async function dumpSlots(page) {
    return await page.evaluate(() => {
        const out = {};
        document.querySelectorAll('[data-panel-slot]').forEach((el) => {
            const r = el.getBoundingClientRect();
            out['slot:' + el.getAttribute('data-panel-slot')] = `${Math.round(r.x)},${Math.round(r.y)} ${Math.round(r.width)}x${Math.round(r.height)} (children=${el.children.length})`;
        });
        document.querySelectorAll('[data-sidebar]').forEach((el) => {
            const r = el.getBoundingClientRect();
            out['sidebar:' + el.getAttribute('data-sidebar')] = `${Math.round(r.x)},${Math.round(r.y)} ${Math.round(r.width)}x${Math.round(r.height)}`;
        });
        return out;
    });
}

(async () => {
    const browser = await chromium.launch({ headless: true });
    try {
        const { ctx, page } = await boot(browser);

        // 1. Play mode default (chrome on, Highscore + Leaderboard off)
        await page.screenshot({ path: '/tmp/e33-play-default.png' });
        console.log('play-default:', JSON.stringify(await dumpSlots(page), null, 2));

        // 2. Press U → Highscore visible
        await page.keyboard.press('KeyU');
        await new Promise((r) => setTimeout(r, 200));
        await page.screenshot({ path: '/tmp/e33-play-U.png' });

        // 3. Press L → Leaderboard visible (with Highscore still on)
        await page.keyboard.press('KeyL');
        await new Promise((r) => setTimeout(r, 200));
        await page.screenshot({ path: '/tmp/e33-play-UL.png' });
        console.log('play-UL:', JSON.stringify(await dumpSlots(page), null, 2));

        // 4. Open editor — default tab (Inspector)
        await page.evaluate(() => { window.__SWAYTRACE_AGENT__.enterBuildMode(); });
        await new Promise((r) => setTimeout(r, 1500));
        await page.screenshot({ path: '/tmp/e33-editor-inspector.png' });
        console.log('editor-inspector:', JSON.stringify(await dumpSlots(page), null, 2));

        // 5. Click the Track tab
        await page.evaluate(() => {
            const btns = Array.from(document.querySelectorAll('[role="tab"]'));
            const t = btns.find((b) => b.textContent?.trim() === 'Track');
            t?.click();
        });
        await new Promise((r) => setTimeout(r, 400));
        await page.screenshot({ path: '/tmp/e33-editor-track.png' });

        // 6. Switch to Decor tool — Sprites tab should auto-promote.
        // Use Playwright's element interaction so we hit the actual
        // pointer-events path; the keyboard hotkey is suppressed when
        // inputs are focused (we just clicked the Track tab).
        await page.locator('[data-panel-slot="ML"] button[aria-label*="Decor"]').click();
        await new Promise((r) => setTimeout(r, 600));
        await page.screenshot({ path: '/tmp/e33-editor-decor.png' });
        const decorDump = await dumpSlots(page);
        const decorTab = await page.evaluate(() => {
            const active = document.querySelector('[role="tab"][aria-selected="true"]');
            return active?.textContent?.trim();
        });
        console.log('editor-decor:', JSON.stringify(decorDump, null, 2));
        console.log('editor-decor active tab:', decorTab);

        await ctx.close();
    } finally {
        await browser.close();
    }
})();
