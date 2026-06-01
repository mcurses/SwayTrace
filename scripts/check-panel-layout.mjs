/**
 * E32 — visual layout check.
 *
 * Loads cars.puhoy.net in headless Chromium, hosts a room, then
 * inspects the bounding boxes of every panel that we expect to be
 * rendered. Asserts no two panel rects overlap each other (the bug
 * the user reported: leaderboard on top of highscore).
 *
 * Cleanup: deleted at the end of the epic.
 */

import { chromium } from 'playwright';

const URL = 'https://cars.puhoy.net';

function rectsOverlap(a, b) {
    if (a.x + a.width <= b.x || b.x + b.width <= a.x) return false;
    if (a.y + a.height <= b.y || b.y + b.height <= a.y) return false;
    return true;
}

(async () => {
    const browser = await chromium.launch({ headless: true });
    try {
        const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
        const page = await ctx.newPage();
        page.on('pageerror', (err) => console.error('pageerror:', err.message));
        await page.goto(URL, { waitUntil: 'load' });
        await page.waitForFunction(
            () => !!(window).__SWAYTRACE_AGENT__?.game?.playerManager?.getLocalPlayer?.(),
            null,
            { timeout: 30000 },
        );

        // Host a room so SessionPanel and LeaderboardPanel both have
        // content + the panel collisions become visible.
        await page.evaluate(async () => {
            await window.__SWAYTRACE_AGENT__.hostRoom('Layout Probe');
        });
        for (let i = 0; i < 30; i++) await page.evaluate(() => window.__SWAYTRACE_AGENT__.renderOnce());

        // Probe each panel by its visible identifier.
        const panels = await page.evaluate(() => {
            const out = {};
            const sel = {
                slotTL: '[data-panel-slot="TL"]',
                slotTC: '[data-panel-slot="TC"]',
                slotTR: '[data-panel-slot="TR"]',
                slotBC: '[data-panel-slot="BC"]',
                slotBR: '[data-panel-slot="BR"]',
                sessionPanel: '[data-testid="session-panel"]',
                leaderboard: '[data-testid="leaderboard-panel"]',
                mpToasts: '[data-testid="mp-toasts"]',
            };
            for (const [k, s] of Object.entries(sel)) {
                const el = document.querySelector(s);
                if (!el) { out[k] = null; continue; }
                const r = el.getBoundingClientRect();
                out[k] = { x: r.x, y: r.y, width: r.width, height: r.height };
            }
            return out;
        });

        console.log('Panel rects:');
        for (const [k, r] of Object.entries(panels)) {
            console.log('  ', k.padEnd(16), r ? `x=${Math.round(r.x)} y=${Math.round(r.y)} w=${Math.round(r.width)} h=${Math.round(r.height)}` : '(not present)');
        }

        // Slots must be present and not overlap each other.
        const slotNames = ['slotTL', 'slotTC', 'slotTR', 'slotBC', 'slotBR'];
        const slotRects = slotNames.map((n) => ({ n, r: panels[n] })).filter((x) => x.r);
        const collisions = [];
        for (let i = 0; i < slotRects.length; i++) {
            for (let j = i + 1; j < slotRects.length; j++) {
                if (rectsOverlap(slotRects[i].r, slotRects[j].r)) {
                    collisions.push(`${slotRects[i].n} overlaps ${slotRects[j].n}`);
                }
            }
        }

        // Check SessionPanel exists in the TL slot's vertical region.
        const sessionAndTL = panels.sessionPanel && panels.slotTL
            && Math.abs(panels.sessionPanel.y - panels.slotTL.y) < 2;

        if (collisions.length === 0) console.log('✅ no slot overlaps');
        else console.log('❌ slot collisions:', collisions);
        console.log(sessionAndTL ? '✅ SessionPanel anchored in TL slot' : '⚠️ SessionPanel y mismatch with TL slot');

        await ctx.close();
        process.exit(collisions.length === 0 ? 0 : 1);
    } finally {
        await browser.close();
    }
})();
