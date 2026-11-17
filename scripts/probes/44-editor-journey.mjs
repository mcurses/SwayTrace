/**
 * S63.10 — the editor journey of epic 63, in a real browser, through the
 * real UI (clicks, keys, mouse drags on the editor canvas). The agent API
 * only reads state, except where noted.
 *
 *  E1  Tracks → New track: the dialog offers loop / empty / built-in copy;
 *      the built-in picker's list is on top of the dialog; the loop opens
 *      in the editor and nothing is stored
 *  E2  the loop has no issues; an empty track says "no road" and Test
 *      refuses with the reason
 *  E3  a node dragged across the road → crossing hint with "Make this a
 *      bridge" → the bridge wizard (a wrong layer keeps it open and says
 *      why, a valid one builds the bridge)
 *  E4  "Show advanced" hides/shows the expert controls and survives a reload
 *  E5  Test drives the unsaved track from its start line, stores nothing,
 *      and P returns to the editor with the unsaved mark intact
 *  E6  the draft autosave survives a reload and is offered back on opening
 *      the editor; Restore brings the work back
 *  E7  Save stores it; Exit without changes leaves at once; Exit with a
 *      change asks; Stay stays; Discard leaves storage as it was
 *  E8  after a reload the track is a card in the track manager, plays from
 *      its card, and is renamed and deleted through the card menu's dialogs
 *  E9  Publish while signed out explains sign-in (no provider contacted);
 *      a community card's Report opens its dialog
 *  E0  no browser prompt/confirm/alert appeared on the whole way
 *
 * Every dialog and dropdown is also checked to be the topmost element at
 * its own centre (a dialog rendered behind the editor fails here).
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

async function openMenu(page, tab) {
    await page.evaluate((t) => {
        window.__SWAYTRACE_AGENT__.game.eventBus.emit('ui:openMenu', { tab: t });
    }, tab);
    return pollPage(page, () => (document.querySelector('[data-testid="main-menu"]') ? true : null), 3000);
}

/** True when the element matched by `selector` (or something inside it) is what a click at its centre would hit. */
async function isOnTop(page, selector) {
    return page.evaluate((sel) => {
        const el = document.querySelector(sel);
        if (!el) return { found: false, onTop: false };
        const r = el.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) return { found: true, onTop: false, reason: 'zero size' };
        const hit = document.elementFromPoint(r.left + r.width / 2, r.top + Math.min(r.height / 2, 20));
        const onTop = !!hit && (el === hit || el.contains(hit));
        return { found: true, onTop, hit: hit ? `${hit.tagName}.${String(hit.className).slice(0, 60)}` : null };
    }, selector);
}

/** The open Mantine modal whose title is `title`, as a selector-friendly check. */
async function modalWithTitle(page, title, timeoutMs = 3000) {
    return pollPage(page, (t) => {
        const titles = [...document.querySelectorAll('.mantine-Modal-title')];
        const hit = titles.find((el) => el.textContent?.trim() === t);
        if (!hit) return null;
        const content = hit.closest('.mantine-Modal-content');
        if (!content) return null;
        content.setAttribute('data-probe-modal', t);
        return true;
    }, timeoutMs, title);
}

function editorState(page) {
    return page.evaluate(() => {
        const a = window.__SWAYTRACE_AGENT__;
        const g = a.game;
        const em = g.modeCoordinator.getEditorManager();
        const s = em?.getEditorState?.() ?? null;
        const stored = Object.keys(localStorage).filter((k) => k.startsWith('customTracks.track.'));
        const save = [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Save');
        return {
            build: a.isInBuildMode(),
            testing: g.modeCoordinator.isTestDriving(),
            trackId: s?.trackId ?? null,
            name: s?.trackName ?? null,
            nodes: s ? s.centerPath.map((n) => ({ id: n.id, x: n.x, y: n.y, layer: n.layer ?? 0 })) : [],
            stored,
            dirty: em?.isDirty?.() ?? null,
            saveTitle: save?.getAttribute('title') ?? null,
            issues: document.querySelector('[data-testid="track-issues"]')?.textContent ?? '',
            currentTrack: a.getCurrentTrackId(),
        };
    });
}

/** Screen position (page CSS px) of an editor node, from the editor's own viewport. */
function nodeScreen(page, nodeId) {
    return page.evaluate((id) => {
        const em = window.__SWAYTRACE_AGENT__.game.modeCoordinator.getEditorManager();
        const s = em.getEditorState();
        const n = s.centerPath.find((x) => x.id === id);
        const canvas = em['editorCanvas'];
        const r = canvas.getBoundingClientRect();
        const p = em['editorViewport'].worldToScreen(n.x, n.y);
        return { x: r.left + p.x, y: r.top + p.y };
    }, nodeId);
}

function worldToPage(page, wx, wy) {
    return page.evaluate(({ wx: x, wy: y }) => {
        const em = window.__SWAYTRACE_AGENT__.game.modeCoordinator.getEditorManager();
        const r = em['editorCanvas'].getBoundingClientRect();
        const p = em['editorViewport'].worldToScreen(x, y);
        return { x: r.left + p.x, y: r.top + p.y };
    }, { wx, wy });
}

async function readToasts(page) {
    return page.evaluate(() => [...document.querySelectorAll('div')]
        .filter((d) => d.children.length === 0 && d.style.fontFamily === 'monospace' && d.style.opacity !== '0')
        .map((d) => d.textContent ?? ''));
}

async function waitToast(page, needle, timeoutMs = 3000) {
    return pollPage(page, (n) => [...document.querySelectorAll('div')]
        .filter((d) => d.children.length === 0 && d.style.fontFamily === 'monospace')
        .map((d) => d.textContent ?? '')
        .find((t) => t.includes(n)) ?? null, timeoutMs, needle, 80);
}

async function boot(page, url = BASE) {
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 120000 });
    await page.waitForFunction(
        () => !!(window.__SWAYTRACE_AGENT__?.game?.playerManager?.getLocalPlayer?.()),
        null, { timeout: 90000 },
    );
    await page.waitForTimeout(500);
}

async function openNewTrackDialog(page) {
    await openMenu(page, 'tracks');
    await jsClick(page, 'menu-tab-tracks');
    await jsClick(page, 'track-toolbar-new');
    return modalWithTitle(page, 'New track');
}

async function pickNewTrack(page, kind) {
    await page.click(`[data-probe-modal="New track"] [data-testid="new-track-${kind}"]`);
    await page.click('[data-testid="new-track-create"]');
    return pollPage(page, () => (window.__SWAYTRACE_AGENT__.isInBuildMode() ? true : null), 4000);
}

/** Blur the focused control so editor keys reach the editor. */
async function blur(page) {
    await page.evaluate(() => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur(); });
}

export async function run({ outDir, browser }) {
    if (!browser) return { pass: false, message: 'browser handle missing' };
    const subdir = path.join(outDir, 'editor-journey');
    await mkdir(subdir, { recursive: true });
    // Let Mantine's open/close transitions (about 200 ms) finish, so a shot
    // shows the settled layering, not a dialog still fading in.
    const shot = async (name) => {
        await page.waitForTimeout(350);
        await page.screenshot({ path: path.join(subdir, `${name}.png`) });
    };

    // Fresh profile: no stored tracks, no draft, no remembered switch.
    const ctx = await browser.newContext({ viewport: { width: 1600, height: 900 } });
    const page = await ctx.newPage();
    page.setDefaultTimeout(8000);
    // The dev server offers only the dev-only fake provider, which the publish
    // dialog leaves out. Answer the provider list locally with "discord" so the
    // sign-in step can be seen; its button is never clicked, nothing leaves
    // this machine.
    let offerDiscord = false;
    await page.route('**/auth/providers', async (route) => {
        if (!offerDiscord) return route.continue();
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ providers: ['discord'] }) });
    });
    const nativeDialogs = [];
    page.on('dialog', async (d) => {
        nativeDialogs.push({ type: d.type(), message: d.message() });
        if (d.type() === 'beforeunload') await d.accept(); else await d.dismiss();
    });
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

    await boot(page);

    // ---- E2b: the empty track says "no road", Test refuses ----
    await step('E2b', async () => {
        const opened = await openNewTrackDialog(page);
        const dialogTop = await isOnTop(page, '[data-probe-modal="New track"]');
        await shot('01-new-track-dialog');
        check('E1a New track dialog opens on top', opened && dialogTop.onTop, dialogTop);
        const inEditor = await pickNewTrack(page, 'empty');
        await page.waitForTimeout(400);
        const st = await editorState(page);
        await shot('02-empty-track');
        check('E2b empty track says there is no road', inEditor && st.issues.includes('There is no road yet'), { issues: st.issues, nodes: st.nodes.length });
        await page.click('[data-testid="editor-test"]');
        const toast = await waitToast(page, 'Cannot test yet');
        const after = await editorState(page);
        await shot('03-empty-test-refused');
        check('E2b Test refuses the empty track and says why', !!toast && after.build && !after.testing, { toast, build: after.build });
        await page.click('[data-testid="editor-exit"]');
        const left = await pollPage(page, () => (!window.__SWAYTRACE_AGENT__.isInBuildMode() ? true : null), 3000);
        const exitAsked = await page.evaluate(() => !!document.querySelector('[data-testid="exit-stay"]'));
        const st2 = await editorState(page);
        check('E2b untouched empty track leaves at once and stores nothing', left && !exitAsked && st2.stored.length === 0, { left, exitAsked, stored: st2.stored });
    });

    // ---- E1: built-in picker on top, then the loop ----
    let trackId = null;
    await step('E1', async () => {
        await openNewTrackDialog(page);
        await page.click('[data-probe-modal="New track"] [data-testid="new-track-builtin"]');
        const picker = await pollPage(page, () => document.querySelector('[data-testid="new-track-builtin-picker"]') ? true : null, 2000);
        await page.click('[data-testid="new-track-builtin-picker"]');
        // The picker's own list (the track manager has a sort box with options too).
        const listOpen = await pollPage(page, () => {
            const input = document.querySelector('[data-testid="new-track-builtin-picker"]');
            const list = input && document.getElementById(input.getAttribute('aria-controls') ?? '');
            const opts = list ? [...list.querySelectorAll('[role="option"]')] : [];
            const opt = opts[1] ?? opts[0];
            if (!opt) return null;
            opt.setAttribute('data-probe-option', '1');
            return opts.map((o) => o.textContent);
        }, 2000);
        const optTop = await isOnTop(page, '[data-probe-option="1"]');
        await shot('04-builtin-picker-open');
        check('E1b built-in picker list is visible above the dialog', picker && listOpen && optTop.onTop, { picker: !!picker, options: listOpen, optTop });
        // Choose an option (closes the list), then switch to the loop.
        if (listOpen) await page.click('[data-probe-option="1"]');
        await page.click('[data-probe-modal="New track"] [data-testid="new-track-loop"]');
        const inEditor = await pickNewTrack(page, 'loop');
        await page.waitForTimeout(500);
        const st = await editorState(page);
        trackId = st.trackId;
        await shot('05-loop-in-editor');
        check('E1c the loop opens in the editor and nothing is stored', inEditor && st.nodes.length === 8 && st.stored.length === 0 && st.name === 'Simple loop',
            { nodes: st.nodes.length, name: st.name, trackId, stored: st.stored });
        check('E2a the loop shows no issues', st.issues === '', { issues: st.issues });
    });

    // ---- E3: crossing → hint → bridge wizard ----
    await step('E3', async () => {
        await blur(page);
        await page.click('[aria-label^="Select ("]');
        // Drag the top node (loop_6) down past the bottom of the oval (its road
        // runs at y≈1150 there): the road then crosses itself. Dragging down keeps
        // the node clear of the crossing hint, which sits under the action bar.
        const from = await nodeScreen(page, 'loop_6');
        const to = await worldToPage(page, 1000, 1250);
        await page.mouse.move(from.x, from.y);
        await page.mouse.down();
        await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 5 });
        await page.mouse.move(to.x, to.y, { steps: 5 });
        await page.mouse.up();
        await page.waitForTimeout(400);
        const st = await editorState(page);
        const moved = st.nodes.find((n) => n.id === 'loop_6');
        const hint = await pollPage(page, () => document.querySelector('[data-testid="make-bridge"]') ? true : null, 2000);
        const hintTop = await isOnTop(page, '[data-testid="make-bridge"]');
        await shot('06-crossing-hint');
        check('E3a dragging a node across shows the crossing hint with "Make this a bridge"',
            st.issues.includes('crosses itself') && !!hint && hintTop.onTop, { issues: st.issues, moved, hintTop, dirty: st.dirty });

        // Clear the selection (click empty space), then the hint with nothing selected says what to select.
        const empty = await worldToPage(page, 1000, 700);
        await page.mouse.click(empty.x, empty.y);
        await page.click('[data-testid="make-bridge"]');
        const selectToast = await waitToast(page, 'select 2+');
        check('E3b with nothing selected the hint says what to select', !!selectToast, { selectToast, toasts: await readToasts(page) });

        // The "select 2+" toast is still showing at the bottom centre, over
        // loop_6: clicks must pass through it to the node.
        const clickLog = [];
        // Select loop_5, loop_6, loop_7 (click, shift-click, shift-click).
        for (const [i, id] of ['loop_5', 'loop_6', 'loop_7'].entries()) {
            const p = await nodeScreen(page, id);
            if (i > 0) await page.keyboard.down('Shift');
            await page.mouse.click(p.x, p.y);
            if (i > 0) await page.keyboard.up('Shift');
            clickLog.push(await page.evaluate(([x, y, id]) => {
                const el = document.elementFromPoint(x, y);
                return { id, hit: el?.tagName ?? null, toast: (el?.textContent ?? '').includes('select 2+') };
            }, [p.x, p.y, id]));
        }
        const selected = await page.evaluate(() => [...window.__SWAYTRACE_AGENT__.game.modeCoordinator.getEditorManager()['selectedNodeIds']]);
        await page.click('[data-testid="make-bridge"]');
        const wizard = await modalWithTitle(page, 'Bridge Wizard');
        const wizTop = await isOnTop(page, '[data-probe-modal="Bridge Wizard"]');
        await shot('07-bridge-wizard');
        check('E3c with 3 nodes selected the hint opens the bridge wizard dialog on top', !!wizard && wizTop.onTop && selected.length === 3, { selected, wizTop, clickLog });

        await page.fill('#bw-layer', '99');
        await page.click('[data-testid="bridge-build"]');
        // Out of range: the number field's own check answers first (the
        // browser's "Value must be less than or equal to 5." bubble); a value
        // the field accepts but the wizard refuses shows in #bw-error.
        const err = await pollPage(page, () => document.querySelector('#bw-error')?.textContent
            || document.querySelector('#bw-layer')?.validationMessage || null, 1500);
        const stillOpen = await page.evaluate(() => !!document.querySelector('[data-testid="bridge-wizard"]'));
        await shot('08-bridge-wizard-wrong-value');
        check('E3d a wrong layer keeps the wizard open and says why', !!err && stillOpen, { err, stillOpen });

        await page.fill('#bw-layer', '1');
        await page.click('[data-testid="bridge-build"]');
        const closed = await pollPage(page, () => !document.querySelector('[data-testid="bridge-wizard"]') ? true : null, 2000);
        await page.waitForTimeout(400);
        const st2 = await editorState(page);
        const layers = Object.fromEntries(st2.nodes.map((n) => [n.id, n.layer]));
        await shot('09-bridge-built');
        check('E3e a valid layer builds the bridge', !!closed && layers.loop_5 === 1 && layers.loop_6 === 1 && layers.loop_7 === 1,
            { layers, issues: st2.issues, stored: st2.stored });
    });

    // ---- E4: Show advanced ----
    const advancedShown = () => page.evaluate(() => {
        const labels = [...document.querySelectorAll('button')].map((b) => b.textContent?.trim());
        return { rebuild: labels.includes('Rebuild'), rebake: labels.includes('Rebake lighting'), model: labels.includes('3D Model') };
    });
    await step('E4', async () => {
        const off = await advancedShown();
        await shot('10-advanced-off');
        // Click the visible label, as a person would (Mantine hides the switch's input).
        await page.getByText('Show advanced', { exact: true }).click();
        await page.waitForTimeout(300);
        const on = await advancedShown();
        const remembered = await page.evaluate(() => localStorage.getItem('editor.showAdvanced'));
        await shot('11-advanced-on');
        check('E4a "Show advanced" off hides, on shows the expert controls', !off.rebuild && !off.rebake && !off.model && on.rebuild && on.rebake && on.model, { off, on, remembered });
    });

    // ---- E5: Test drives the unsaved track ----
    await step('E5', async () => {
        await blur(page);
        await page.click('[data-testid="editor-test"]');
        const testing = await pollPage(page, () => (window.__SWAYTRACE_AGENT__.game.modeCoordinator.isTestDriving() && !window.__SWAYTRACE_AGENT__.isInBuildMode()) ? true : null, 4000);
        await page.waitForTimeout(800);
        const st = await editorState(page);
        const car = await page.evaluate(() => {
            const a = window.__SWAYTRACE_AGENT__;
            const c = a.game.playerManager.getLocalPlayer().car;
            return { x: c.position.x, y: c.position.y };
        });
        // The loop's start line spans the road at loop_0 = (1700, 700) editor units.
        const start = await page.evaluate(() => {
            const em = window.__SWAYTRACE_AGENT__.game.modeCoordinator.getEditorManager();
            return em.toTestBundle().finishSpawn;
        });
        const dist = start ? Math.hypot(car.x - start.x, car.y - start.y) : null;
        await shot('12-test-drive');
        check('E5a Test drives the unsaved track from its start, storing nothing',
            !!testing && st.currentTrack === trackId && st.stored.length === 0 && dist !== null && dist < 50,
            { testing: !!testing, currentTrack: st.currentTrack, trackId, stored: st.stored, car, start, dist });

        // Back to the editor with P.
        await blur(page);
        await page.keyboard.press('KeyP');
        const back = await pollPage(page, () => window.__SWAYTRACE_AGENT__.isInBuildMode() ? true : null, 3000);
        await page.waitForTimeout(400);
        const st2 = await editorState(page);
        const layers = st2.nodes.filter((n) => n.layer === 1).length;
        await shot('13-back-from-test');
        check('E5b P returns to the editor with the unsaved work and its mark', !!back && st2.trackId === trackId && st2.dirty === true
            && (st2.saveTitle ?? '').startsWith('Unsaved') && layers === 3 && st2.stored.length === 0,
            { back: !!back, trackId: st2.trackId, dirty: st2.dirty, saveTitle: st2.saveTitle, bridgeNodes: layers });
    });

    // ---- E6: draft autosave survives a reload ----
    await step('E6', async () => {
        // A fresh change so the autosave timer has something newer to write.
        await page.waitForTimeout(6500);
        const draft = await page.evaluate(() => {
            const raw = localStorage.getItem('editorDraft.v1');
            if (!raw) return null;
            const d = JSON.parse(raw);
            return { trackId: d.trackId ?? d.bundle?.id, nodes: d.bundle?.centerPath?.length };
        });
        const warns = await page.evaluate(() => {
            const e = new Event('beforeunload', { cancelable: true });
            window.dispatchEvent(e);
            return e.defaultPrevented;
        });
        check('E6a a draft is written while editing, and leaving the page would warn', !!draft && draft.trackId === trackId && warns, { draft, warns });

        await boot(page);
        const advancedRemembered = await page.evaluate(() => localStorage.getItem('editor.showAdvanced'));
        await openMenu(page, 'play');
        await jsClick(page, 'menu-open-editor');
        const offer = await modalWithTitle(page, 'Restore unsaved work?', 4000);
        const offerTop = await isOnTop(page, '[data-probe-modal="Restore unsaved work?"]');
        await shot('14-restore-offer');
        check('E6b after a reload, opening the editor offers the unsaved work', !!offer && offerTop.onTop, { offerTop });
        await page.click('[data-testid="draft-restore"]');
        await page.waitForTimeout(500);
        const st = await editorState(page);
        await shot('15-restored');
        check('E6c Restore brings the work back, marked unsaved', st.trackId === trackId && st.nodes.filter((n) => n.layer === 1).length === 3 && st.dirty === true,
            { trackId: st.trackId, nodes: st.nodes.length, dirty: st.dirty, saveTitle: st.saveTitle });
        const adv = await advancedShown();
        check('E4b "Show advanced" is remembered across the reload', advancedRemembered !== null && adv.rebuild, { advancedRemembered, adv });
    });

    // ---- E7: Save, Exit without changes, Exit with a change ----
    let storedJson = null;
    await step('E7', async () => {
        await page.click('button[title="Unsaved changes — click to save"]');
        await page.waitForTimeout(500);
        const st = await editorState(page);
        storedJson = await page.evaluate((id) => localStorage.getItem(`customTracks.track.${id}`), trackId);
        await shot('16-saved');
        check('E7a Save stores the track and clears the mark', !!storedJson && st.dirty === false && st.stored.includes(`customTracks.track.${trackId}`), { stored: st.stored, dirty: st.dirty, saveTitle: st.saveTitle });

        await page.click('[data-testid="editor-exit"]');
        const left = await pollPage(page, () => !window.__SWAYTRACE_AGENT__.isInBuildMode() ? true : null, 2000);
        const st2 = await editorState(page);
        await shot('17-exit-no-changes');
        check('E7b Exit with no changes leaves at once', !!left && st2.currentTrack === trackId, { left: !!left, currentTrack: st2.currentTrack });

        // Back in (P opens the editor on the driven, now stored, track) and change something.
        await blur(page);
        await page.keyboard.press('KeyP');
        await pollPage(page, () => window.__SWAYTRACE_AGENT__.isInBuildMode() ? true : null, 3000);
        await page.waitForTimeout(400);
        await blur(page);
        await page.click('[aria-label^="Select ("]');
        const from = await nodeScreen(page, 'loop_5');
        await page.mouse.move(from.x, from.y);
        await page.mouse.down();
        await page.mouse.move(from.x - 40, from.y - 30, { steps: 5 });
        await page.mouse.up();
        await page.waitForTimeout(300);
        const changed = await editorState(page);

        await page.click('[data-testid="editor-exit"]');
        const asked = await modalWithTitle(page, 'Leave the editor?');
        const askTop = await isOnTop(page, '[data-probe-modal="Leave the editor?"]');
        await shot('18-exit-asks');
        check('E7c Exit after a change asks Save / Discard / Stay', !!asked && askTop.onTop && changed.dirty === true, { askTop, dirty: changed.dirty });

        await page.click('[data-testid="exit-stay"]');
        await page.waitForTimeout(400);
        const stay = await editorState(page);
        await shot('19-stayed');
        check('E7d Stay keeps the editor open with the change', stay.build && stay.dirty === true, { build: stay.build, dirty: stay.dirty });

        await page.click('[data-testid="editor-exit"]');
        await modalWithTitle(page, 'Leave the editor?');
        await page.click('[data-testid="exit-discard"]');
        const gone = await pollPage(page, () => !window.__SWAYTRACE_AGENT__.isInBuildMode() ? true : null, 2000);
        const after = await page.evaluate((id) => localStorage.getItem(`customTracks.track.${id}`), trackId);
        await shot('20-discarded');
        check('E7e Discard leaves the editor and storage as it was', !!gone && after === storedJson, { gone: !!gone, unchanged: after === storedJson });
    });

    // ---- E8: after a reload, the card: play, rename, delete ----
    await step('E8', async () => {
        await boot(page);
        await openMenu(page, 'tracks');
        await jsClick(page, 'menu-tab-tracks');
        const card = await pollPage(page, (id) => document.querySelector(`[data-testid="track-card-${id}"]`) ? true : null, 4000, trackId);
        await page.waitForTimeout(800);
        await shot('21-card-after-reload');
        check('E8a after a reload the saved track is a card in the track manager', !!card, { trackId });

        await page.click(`[data-testid="track-play-${trackId}"]`);
        const playing = await pollPage(page, (id) => window.__SWAYTRACE_AGENT__.getCurrentTrackId() === id ? true : null, 4000, trackId);
        await page.waitForTimeout(500);
        await shot('22-playing-from-card');
        check('E8b the card plays the track', !!playing, { current: await page.evaluate(() => window.__SWAYTRACE_AGENT__.getCurrentTrackId()) });

        await openMenu(page, 'tracks');
        await jsClick(page, 'menu-tab-tracks');
        await pollPage(page, (id) => document.querySelector(`[data-testid="track-menu-${id}"]`) ? true : null, 3000, trackId);
        await page.click(`[data-testid="track-menu-${trackId}"]`);
        await pollPage(page, () => document.querySelector('[data-testid="track-action-rename"]') ? true : null, 2000);
        const menuTop = await isOnTop(page, '[data-testid="track-action-rename"]');
        await shot('23-card-menu');
        await page.click('[data-testid="track-action-rename"]');
        const renameInput = await pollPage(page, () => document.querySelector('[data-testid="rename-track-input"]') ? true : null, 2000);
        const renameTop = await isOnTop(page, '[data-testid="rename-track-input"]');
        await page.fill('[data-testid="rename-track-input"]', 'Probe bridge loop');
        await shot('24-rename-dialog');
        await page.click('[data-testid="rename-track-ok"]');
        const renamed = await pollPage(page, (id) => {
            const raw = localStorage.getItem(`customTracks.track.${id}`);
            return raw && JSON.parse(raw).name === 'Probe bridge loop' ? true : null;
        }, 3000, trackId);
        check('E8c the card menu (on top) renames through an app dialog', menuTop.onTop && !!renameInput && renameTop.onTop && !!renamed, { menuTop, renameTop, renamed: !!renamed });

        await page.click(`[data-testid="track-menu-${trackId}"]`);
        await pollPage(page, () => document.querySelector('[data-testid="track-action-delete"]') ? true : null, 2000);
        await page.click('[data-testid="track-action-delete"]');
        const delOk = await pollPage(page, () => document.querySelector('[data-testid="delete-track-ok"]') ? true : null, 2000);
        const delTop = await isOnTop(page, '[data-testid="delete-track-ok"]');
        await shot('25-delete-dialog');
        await page.click('[data-testid="delete-track-ok"]');
        const deleted = await pollPage(page, (id) => localStorage.getItem(`customTracks.track.${id}`) === null
            && !document.querySelector(`[data-testid="track-card-${id}"]`) ? true : null, 3000, trackId);
        await shot('26-deleted');
        check('E8d the card menu deletes through an app dialog', !!delOk && delTop.onTop && !!deleted, { delTop, deleted: !!deleted });
        await page.keyboard.press('Escape');
    });

    // ---- E9: Publish signed out; Report on a community card ----
    await step('E9', async () => {
        await openNewTrackDialog(page);
        await pickNewTrack(page, 'loop');
        await page.waitForTimeout(400);
        offerDiscord = true;
        await page.click('[data-testid="editor-publish"]');
        const dialog = await modalWithTitle(page, 'Publish to the community', 4000);
        const signIn = await pollPage(page, () => {
            const btns = [...document.querySelectorAll('[data-testid^="publish-signin-"]')];
            return btns.length > 0 ? btns.map((b) => b.textContent) : null;
        }, 5000);
        const text = await page.evaluate(() => document.querySelector('[data-probe-modal="Publish to the community"]')?.textContent ?? '');
        const top = await isOnTop(page, '[data-probe-modal="Publish to the community"]');
        await shot('27-publish-signed-out');
        check('E9a Publish while signed out explains sign-in in an app dialog', !!dialog && !!signIn && top.onTop && /sign/i.test(text),
            { signIn, top, text: text.slice(0, 300) });
        await page.click('[data-testid="publish-close"]');
        await page.click('[data-testid="editor-exit"]');
        if (await modalWithTitle(page, 'Leave the editor?', 1500)) await page.click('[data-testid="exit-discard"]');
        await pollPage(page, () => !window.__SWAYTRACE_AGENT__.isInBuildMode() ? true : null, 2000);

        await openMenu(page, 'tracks');
        await jsClick(page, 'menu-tab-tracks');
        await page.click('[data-testid="track-toolbar-browse"]');
        const listed = await pollPage(page, () => {
            if (document.querySelector('[data-testid="community-report"]')) return 'cards';
            if (document.querySelector('[data-testid="community-empty"]')) return 'empty';
            if (document.querySelector('[data-testid="community-error"]')) return 'error';
            return null;
        }, 8000);
        await shot('28-community-list');
        if (listed !== 'cards') {
            check('E9b Report on a community card (list was not filled)', false, { listed });
            return;
        }
        await page.click('[data-testid="community-report"]');
        const reportDialog = await pollPage(page, () => {
            const el = document.querySelector('[data-testid="report-send"]');
            const c = el?.closest('.mantine-Modal-content');
            if (!c) return null;
            c.setAttribute('data-probe-modal', 'report');
            return true;
        }, 3000);
        const reportTop = await isOnTop(page, '[data-probe-modal="report"]');
        await shot('29-report-dialog');
        await page.click('[data-testid="report-send"]');
        const answer = await pollPage(page, () => document.querySelector('[data-testid="report-answer"]')?.textContent ?? null, 5000);
        await shot('30-report-answer');
        check('E9b Report on a community card opens its dialog and says what the server answered', !!reportDialog && reportTop.onTop && !!answer,
            { reportTop, answer });
    });

    check('E0 no browser prompt, confirm or alert appeared', nativeDialogs.filter((d) => d.type !== 'beforeunload').length === 0, { nativeDialogs, pageErrors: pageErrors.slice(0, 5) });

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
