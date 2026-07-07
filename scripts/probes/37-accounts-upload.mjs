/**
 * E56.4 — accounts + upload moderation UI journey (fake provider; the
 * harness spawns the game server with DEV_FAKE_AUTH=1).
 *
 *   A1 — ?authToken bootstrap: a context booted with the token is
 *        signed in (getAuthInfo) and the player name is claimed from
 *        the account display name
 *   A2 — the gear popover shows the signed-in account section
 *   A3 — publishing a local custom track through the REAL host path
 *        succeeds with auth and lands as status 'pending' (owner sees
 *        it via mine=1; the public community list does NOT include it)
 *   A4 — admin approve → the track appears in the community list
 *   A5 — a logged-OUT context publishing via the same path fails and
 *        surfaces the sign-in reason as a toast
 */

import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FIXTURES_DIR = path.join(__dirname, 'fixtures');
const API = 'http://localhost:3000';
const TRACK = 'custom_rampeval';

async function loadAllFixtures(page) {
    const files = (await readdir(FIXTURES_DIR)).filter(f => f.endsWith('.json'));
    for (const f of files) {
        const bundle = JSON.parse(await readFile(path.join(FIXTURES_DIR, f), 'utf8'));
        await page.evaluate((b) => {
            window.__SWAYTRACE_AGENT__.loadCustomBundle(b);
        }, bundle);
    }
}

async function bootClient(browser, url) {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const page = await ctx.newPage();
    await page.goto(url, { waitUntil: 'load' });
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

export async function run({ outDir, browser }) {
    if (!browser) return { pass: false, message: 'browser handle missing' };
    const subdir = path.join(outDir, 'accounts-upload');
    await mkdir(subdir, { recursive: true });

    // Distinct account per run so quotas from earlier runs can't bleed in.
    const runTag = `probe-${Date.now().toString(36)}`;

    // ---- fake logins (node side) ----
    const userRes = await fetch(`${API}/auth/fake?name=${runTag}&format=json`);
    if (!userRes.ok) {
        return { pass: false, message: `fake auth unavailable (${userRes.status}) — harness must set DEV_FAKE_AUTH=1` };
    }
    const { token: userToken } = await userRes.json();
    const { token: adminToken } = await (await fetch(`${API}/auth/fake?name=probemod&format=json`)).json();

    // ---- A1: token bootstrap + name claim ----
    const { ctx, page } = await bootClient(browser,
        `http://localhost:9000/?authToken=${encodeURIComponent(userToken)}`);
    const auth = await page.evaluate(async () => await window.__SWAYTRACE_AGENT__.getAuthInfo());
    const claimedName = await pollPage(page, (want) => {
        const lp = window.__SWAYTRACE_AGENT__.game.playerManager.getLocalPlayer();
        return lp?.name === want ? lp.name : null;
    }, 4000, runTag.slice(0, 8));
    const urlStripped = await page.evaluate(() => !window.location.search.includes('authToken'));
    const a1Pass = auth?.displayName === runTag && !!claimedName && urlStripped;

    // ---- A2: account section in the menu's Garage tab (E57) ----
    await page.keyboard.press('Escape'); // opens MainMenu in play mode
    await page.click('[data-testid="menu-tab-garage"]');
    const accountShown = await pollPage(page, (want) => {
        const el = document.querySelector('[data-testid="account-name"]');
        return el && el.textContent === want ? true : null;
    }, 3000, runTag);
    await page.keyboard.press('Escape'); // close the menu again
    const a2Pass = !!accountShown;

    // ---- A3: real publish path → pending, hidden from community ----
    await page.evaluate(async (tid) => {
        const a = window.__SWAYTRACE_AGENT__;
        a.game.loadTrack(tid);
        a.enterPlayMode();
        for (let i = 0; i < 20; i++) a.renderOnce();
    }, TRACK);
    const publishedId = await page.evaluate(async () =>
        await window.__SWAYTRACE_AGENT__.game.publishCurrentTrackIfLocal());
    const serverId = publishedId.startsWith('shared_') ? publishedId.slice('shared_'.length) : '';
    let minePending = false;
    let hiddenFromPublic = false;
    if (serverId) {
        const mine = await (await fetch(`${API}/tracks?mine=1`, {
            headers: { authorization: `Bearer ${userToken}` },
        })).json();
        minePending = mine.some((t) => t.id === serverId && t.status === 'pending');
        const pub = await (await fetch(`${API}/tracks`)).json();
        hiddenFromPublic = !pub.some((t) => t.id === serverId);
    }
    const a3Pass = !!serverId && minePending && hiddenFromPublic;

    // ---- A4: admin approve → community-visible ----
    let a4Pass = false;
    if (serverId) {
        const approve = await fetch(`${API}/admin/tracks/${serverId}/approve`, {
            method: 'POST', headers: { authorization: `Bearer ${adminToken}` },
        });
        const pub = await (await fetch(`${API}/tracks`)).json();
        a4Pass = approve.ok && pub.some((t) => t.id === serverId);
    }

    await page.screenshot({ path: path.join(subdir, 'signed-in.png') });

    // ---- A5: logged-out publish fails with a surfaced reason ----
    const { ctx: ctxAnon, page: pageAnon } = await bootClient(browser, 'http://localhost:9000');
    await pageAnon.evaluate(async (tid) => {
        const a = window.__SWAYTRACE_AGENT__;
        a.game.loadTrack(tid);
        a.enterPlayMode();
        for (let i = 0; i < 20; i++) a.renderOnce();
    }, TRACK);
    const anonResult = await pageAnon.evaluate(async () =>
        await window.__SWAYTRACE_AGENT__.game.publishCurrentTrackIfLocal());
    const anonToast = await pollPage(pageAnon, () => {
        const el = document.querySelector('[data-testid="mp-toasts"]');
        return el && /sign in/i.test(el.textContent || '') ? true : null;
    }, 3000);
    const a5Pass = anonResult === TRACK && !!anonToast; // unchanged id = publish refused

    const asserts = [
        { id: 'A1-token-bootstrap-name-claim', pass: a1Pass, detail: { account: auth?.displayName, claimedName, urlStripped } },
        { id: 'A2-account-section-visible', pass: a2Pass, detail: { accountShown: !!accountShown } },
        { id: 'A3-publish-pending-hidden', pass: a3Pass, detail: { publishedId, minePending, hiddenFromPublic } },
        { id: 'A4-approve-community-visible', pass: a4Pass, detail: { serverId } },
        { id: 'A5-anon-publish-refused-toast', pass: a5Pass, detail: { anonResult, anonToast: !!anonToast } },
    ];

    await writeFile(path.join(subdir, 'checklist.json'), JSON.stringify({
        at: new Date().toISOString(), asserts,
    }, null, 2));

    await ctx.close();
    await ctxAnon.close();

    const failed = asserts.filter(a => !a.pass);
    return {
        pass: failed.length === 0,
        message: failed.length === 0
            ? `${asserts.length}/${asserts.length} assertions passed`
            : `failed: ${failed.map(f => f.id).join(', ')}`,
    };
}
