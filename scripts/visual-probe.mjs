#!/usr/bin/env node
/**
 * Visual probe harness for SwayTrace.
 *
 * Spins up the dev server + game server, launches headless Chrome,
 * loads a fixture track, drives the local car along scripted scenarios
 * via window.__SWAYTRACE_AGENT__, and asserts visual outcomes (pixel
 * values + screenshot snapshots).
 *
 * Usage:
 *   node scripts/visual-probe.mjs                       # run all probes
 *   node scripts/visual-probe.mjs trails-on-bridge      # run one probe
 *   node scripts/visual-probe.mjs --headed              # show the browser
 *
 * Output:
 *   - exit code 0 on full pass, 1 on any failure
 *   - per-probe screenshots saved under agent-docs/visual-probes/
 *   - per-probe report printed to stdout
 */

import { spawn } from 'node:child_process';
import { readFile, writeFile, mkdir, readdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import http from 'node:http';
import net from 'node:net';
import { chromium } from 'playwright';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const PROBES_DIR = path.join(__dirname, 'probes');
const OUT_DIR = path.join(REPO_ROOT, 'agent-docs/visual-probes');

const HEADED = process.argv.includes('--headed');
const probeFilter = process.argv.slice(2).filter(a => !a.startsWith('--'));
// All remaining --key=value (and --flag) args are forwarded to each probe
// as probeArgs. The harness's own flag --headed is stripped.
const probeArgs = process.argv.slice(2).filter(a => a.startsWith('--') && a !== '--headed');

const DEV_PORT = 9000;
const GAME_PORT = 3000;

async function isPortOpen(port) {
    return new Promise((resolve) => {
        const sock = net.createConnection(port, '127.0.0.1');
        sock.once('connect', () => { sock.end(); resolve(true); });
        sock.once('error', () => resolve(false));
    });
}

async function waitForPort(port, label, timeoutMs = 60000) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
        if (await isPortOpen(port)) {
            console.log(`  ✓ ${label} on :${port}`);
            return;
        }
        await new Promise(r => setTimeout(r, 250));
    }
    throw new Error(`${label} did not start on :${port} within ${timeoutMs}ms`);
}

function spawnDetached(cmd, args, label) {
    const child = spawn(cmd, args, {
        cwd: REPO_ROOT,
        stdio: ['ignore', 'pipe', 'pipe'],
        // E56 — fake auth on for probes (dev harness only; the fake
        // provider is hard-off under NODE_ENV=production regardless).
        env: {
            ...process.env, BROWSER: 'none', NODE_ENV: 'development',
            DEV_FAKE_AUTH: '1', ADMIN_DISCORD_IDS: 'probemod',
        },
    });
    child.stdout.on('data', (b) => process.stderr.write(`[${label}] ${b}`));
    child.stderr.on('data', (b) => process.stderr.write(`[${label}!] ${b}`));
    child.on('exit', (code) => {
        if (code !== 0 && code !== null) console.error(`[${label}] exited ${code}`);
    });
    return child;
}

async function loadProbes() {
    const files = (await readdir(PROBES_DIR)).filter(f => f.endsWith('.mjs')).sort();
    const probes = [];
    for (const f of files) {
        const name = path.basename(f, '.mjs');
        if (probeFilter.length > 0 && !probeFilter.includes(name)) continue;
        const mod = await import(path.join(PROBES_DIR, f));
        if (!mod.run) {
            console.error(`probe ${name} has no exported run()`);
            continue;
        }
        probes.push({ name, run: mod.run });
    }
    return probes;
}

async function main() {
    let dev, server, browser, gameServerStarted = false, devServerStarted = false;
    const startedAt = Date.now();
    try {
        // Spawn servers if they're not already up.
        if (!(await isPortOpen(DEV_PORT))) {
            console.log('Starting webpack-dev-server...');
            dev = spawnDetached('npx', ['webpack', 'serve'], 'dev');
            devServerStarted = true;
        } else {
            console.log(`  ✓ dev server already on :${DEV_PORT}`);
        }
        if (!(await isPortOpen(GAME_PORT))) {
            console.log('Starting game server (ts-node server.ts)...');
            server = spawnDetached('npx', ['ts-node', 'server.ts'], 'srv');
            gameServerStarted = true;
        } else {
            console.log(`  ✓ game server already on :${GAME_PORT}`);
        }

        await waitForPort(DEV_PORT, 'dev server', 90000);
        await waitForPort(GAME_PORT, 'game server', 30000);

        console.log('Launching headless Chrome...');
        browser = await chromium.launch({ channel: 'chrome', headless: !HEADED });
        const ctx = await browser.newContext({ viewport: { width: 1600, height: 900 } });
        const page = await ctx.newPage();

        // S44.3 — `--glcomposite` runs the WHOLE suite with the GL
        // composite chain forced on (runtime override, see PerfFlags).
        // Lets the lighting/ramp probes double as GL regression checks.
        if (process.argv.includes('--glcomposite')) {
            await page.addInitScript(() => { window.__SWAYTRACE_GLCOMPOSITE__ = true; });
            console.log('  → GL composite chain FORCED ON for this run');
        }

        // Surface page console for diagnostics
        page.on('console', (msg) => {
            const t = msg.type();
            if (t === 'error' || t === 'warning') console.error(`  [console.${t}] ${msg.text()}`);
        });
        page.on('pageerror', (err) => console.error(`  [pageerror] ${err.message}`));

        // `domcontentloaded` + a generous timeout so the probe still loads on a
        // busy dev machine (the 13 MiB bundle's `load` event can exceed 30 s
        // under heavy system load); the runtime-ready waitForFunction below is
        // the real gate for "app is up".
        await page.goto(`http://localhost:${DEV_PORT}`, { waitUntil: 'domcontentloaded', timeout: 120000 });

        // Wait for AgentFacade to be installed + game runtime up.
        await page.waitForFunction(() => !!(window.__SWAYTRACE_AGENT__?.game?.playerManager?.getLocalPlayer?.()), null, { timeout: 90000 });

        // Pre-load every fixture bundle into the page's localStorage so probes can refer to them by id.
        const fixturesDir = path.join(PROBES_DIR, 'fixtures');
        try {
            const fixtureFiles = (await readdir(fixturesDir)).filter(f => f.endsWith('.json'));
            for (const f of fixtureFiles) {
                const bundle = JSON.parse(await readFile(path.join(fixturesDir, f), 'utf8'));
                await page.evaluate((b) => {
                    window.__SWAYTRACE_AGENT__.loadCustomBundle(b);
                }, bundle);
                console.log(`  ✓ loaded fixture ${f} (id=${bundle.id}, name=${bundle.name})`);
            }
        } catch (e) {
            if (e.code !== 'ENOENT') console.error(`  ! fixture load: ${e.message}`);
        }

        await mkdir(OUT_DIR, { recursive: true });

        const probes = await loadProbes();
        if (probes.length === 0) {
            console.error('No probes found');
            process.exit(1);
        }

        const results = [];
        for (const probe of probes) {
            console.log(`\n--- ${probe.name} ---`);
            const probeStart = Date.now();
            try {
                // Test isolation: reset per-frame state so probes don't pollute each other.
                await page.evaluate(() => window.__SWAYTRACE_AGENT__?.resetLayerStates?.());
                const result = await probe.run({ page, outDir: OUT_DIR, browser, probeArgs });
                const dur = Date.now() - probeStart;
                if (result?.pass) {
                    console.log(`  ✓ PASS (${dur}ms) ${result.message ?? ''}`);
                } else {
                    console.log(`  ✗ FAIL (${dur}ms) ${result?.message ?? '(no message)'}`);
                }
                results.push({ name: probe.name, ...(result ?? { pass: false, message: 'no result' }), durationMs: dur });
            } catch (e) {
                console.log(`  ✗ ERROR ${e.message}`);
                results.push({ name: probe.name, pass: false, message: e.message, durationMs: Date.now() - probeStart });
            }
        }

        const pass = results.filter(r => r.pass).length;
        const fail = results.length - pass;
        console.log(`\n=== Summary: ${pass} pass, ${fail} fail (${Date.now() - startedAt}ms) ===`);
        if (fail > 0) {
            for (const r of results.filter(r => !r.pass)) console.log(`  ✗ ${r.name}: ${r.message}`);
        }
        await writeFile(path.join(OUT_DIR, 'last-run.json'), JSON.stringify({ at: new Date().toISOString(), results }, null, 2));
        process.exit(fail > 0 ? 1 : 0);
    } finally {
        if (browser) await browser.close().catch(() => {});
        if (gameServerStarted && server) server.kill('SIGTERM');
        if (devServerStarted && dev) dev.kill('SIGTERM');
    }
}

main().catch(e => {
    console.error('FATAL:', e);
    process.exit(2);
});
