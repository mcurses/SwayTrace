/**
 * E65.8 — the deployed server's settings live in a file on the host that
 * `npm run deploy` does not overwrite. `scripts/deploy/ecosystem.config.js`
 * (which the deploy does overwrite) reads it each time pm2 loads it.
 */
import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const ECOSYSTEM = join(__dirname, '..', '..', '..', 'scripts', 'deploy', 'ecosystem.config.js');
const load = createRequire(__filename);

interface PmApp { name: string; env: Record<string, string | number> }

function loadWith(envFile: string | undefined): PmApp {
    const before = process.env.SWAYTRACE_ENV_FILE;
    if (envFile === undefined) delete process.env.SWAYTRACE_ENV_FILE;
    else process.env.SWAYTRACE_ENV_FILE = envFile;
    try {
        let spec: { apps: PmApp[] } | undefined;
        jest.isolateModules(() => { spec = load(ECOSYSTEM) as { apps: PmApp[] }; });
        if (!spec) throw new Error('ecosystem.config.js did not load');
        return spec.apps[0];
    } finally {
        if (before === undefined) delete process.env.SWAYTRACE_ENV_FILE;
        else process.env.SWAYTRACE_ENV_FILE = before;
    }
}

let dir = '';
afterEach(() => { if (dir) rmSync(dir, { recursive: true, force: true }); dir = ''; });

describe('host settings file (E65.8)', () => {
    it('adds every KEY=VALUE of the file to the server environment', () => {
        dir = mkdtempSync(join(tmpdir(), 'swaytrace-env-'));
        const file = join(dir, 'swaytrace.env');
        writeFileSync(file, [
            '# sign-in',
            'SWAYTRACE_AUTH_SECRET=made-up-made-up-made-up-made-up-1234',
            'GOOGLE_CLIENT_ID = made-up.apps.example',
            'export GOOGLE_CLIENT_SECRET="made-up secret"',
            "APPLE_PRIVATE_KEY_PATH='/home/someone/.config/swaytrace/AuthKey_ABC.p8'",
            'SWAYTRACE_ADMINS=discord:1,google:2',
            '',
            'not a setting',
        ].join('\n'));
        const app = loadWith(file);
        expect(app.name).toBe('swaytrace');
        expect(app.env).toMatchObject({
            NODE_ENV: 'production',
            PORT: 3001,
            SWAYTRACE_AUTH_SECRET: 'made-up-made-up-made-up-made-up-1234',
            GOOGLE_CLIENT_ID: 'made-up.apps.example',
            GOOGLE_CLIENT_SECRET: 'made-up secret',
            APPLE_PRIVATE_KEY_PATH: '/home/someone/.config/swaytrace/AuthKey_ABC.p8',
            SWAYTRACE_ADMINS: 'discord:1,google:2',
        });
        expect(Object.keys(app.env)).not.toContain('not a setting');
    });

    it('cannot switch production off, but may move the port', () => {
        dir = mkdtempSync(join(tmpdir(), 'swaytrace-env-'));
        const file = join(dir, 'swaytrace.env');
        writeFileSync(file, 'NODE_ENV=development\nDEV_FAKE_AUTH=1\nPORT=3005\n');
        const app = loadWith(file);
        expect(app.env.NODE_ENV).toBe('production');
        expect(app.env.PORT).toBe('3005');
    });

    it('without the file the server still gets its defaults', () => {
        const app = loadWith('/nonexistent/swaytrace.env');
        expect(app.env).toEqual({ NODE_ENV: 'production', PORT: 3001 });
    });
});
