/**
 * P141 — editor keys and the empty editor round trip, in a real browser.
 *
 *  K1  P in play mode opens the editor
 *  K2  P inside the editor selects the pen tool and stays in the editor
 *  K3  leaving an editor in which nothing was made saves no track and
 *      keeps the player on the track they were driving
 *  K4  Tab with a button focused moves focus instead of being swallowed
 */

import { mkdir } from 'node:fs/promises';
import path from 'node:path';

export async function run({ page, outDir }) {
    const subdir = path.join(outDir, 'editor-keys');
    await mkdir(subdir, { recursive: true });
    const asserts = [];

    const state = () => page.evaluate(() => {
        const g = window.__SWAYTRACE_AGENT__.game;
        const mm = g.modeCoordinator.getModeManager();
        return {
            build: mm.isBuildMode(),
            track: g.session?.trackName ?? '',
            stored: Object.keys(localStorage).filter((k) => k.startsWith('customTracks.track.')).map((k) => JSON.parse(localStorage.getItem(k))).map((b) => `${b.id}:${b.name}`),
            focus: document.activeElement?.tagName ?? null,
            focusText: (document.activeElement?.textContent ?? '').trim().slice(0, 30),
        };
    });

    await page.evaluate(() => {
        const a = window.__SWAYTRACE_AGENT__;
        a.enterPlayMode();
        a.game.loadTrack('bounds2');
        if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    });
    const before = await state();

    await page.keyboard.press('KeyP');
    await page.waitForTimeout(400);
    const inEditor = await state();
    asserts.push({ id: 'K1 P opens the editor from play', pass: !before.build && inEditor.build, detail: { before: before.build, after: inEditor.build } });

    await page.keyboard.press('KeyP');
    await page.waitForTimeout(300);
    const afterPen = await state();
    asserts.push({ id: 'K2 P in the editor stays in the editor', pass: afterPen.build, detail: afterPen.build });
    await page.screenshot({ path: path.join(subdir, 'editor-after-p.png') });

    // K4 — focus the first visible button, press Tab, focus must move on.
    const focused = await page.evaluate(() => {
        const b = [...document.querySelectorAll('button')].find((el) => el.offsetParent !== null && !el.disabled);
        if (!b) return null;
        b.focus();
        return (b.textContent ?? '').trim().slice(0, 30);
    });
    const previewBefore = await page.evaluate(() => window.__SWAYTRACE_AGENT__.game.modeCoordinator.getEditorManager().previewMode);
    await page.keyboard.press('Tab');
    await page.waitForTimeout(150);
    const afterTab = await state();
    const previewAfter = await page.evaluate(() => window.__SWAYTRACE_AGENT__.game.modeCoordinator.getEditorManager().previewMode);
    asserts.push({
        id: 'K4 Tab moves focus between editor controls',
        pass: focused !== null && afterTab.focus !== 'BODY' && afterTab.focusText !== focused && previewBefore === previewAfter,
        detail: { from: focused, to: afterTab.focusText, toTag: afterTab.focus, previewBefore, previewAfter },
    });

    await page.evaluate(() => {
        if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
        window.__SWAYTRACE_AGENT__.game.modeCoordinator.enterPlayMode();
    });
    await page.waitForTimeout(500);
    const back = await state();
    asserts.push({
        id: 'K3 empty editor round trip saves nothing and keeps the track',
        pass: !back.build && back.track === before.track && back.stored.length === before.stored.length,
        detail: { track: back.track, storedBefore: before.stored, storedAfter: back.stored },
    });
    await page.screenshot({ path: path.join(subdir, 'back-in-play.png') });

    const failed = asserts.filter((x) => !x.pass);
    for (const x of asserts) console.log(`    ${x.pass ? '✓' : '✗'} ${x.id}: ${JSON.stringify(x.detail)}`);
    return {
        pass: failed.length === 0,
        message: failed.length === 0
            ? `${asserts.length}/${asserts.length} assertions passed`
            : `failed: ${failed.map((f) => f.id).join('; ')}`,
    };
}
