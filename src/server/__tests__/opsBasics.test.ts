/**
 * E60.6 — ops basics: the production start rule and the backup.
 */
import { describe, expect, it } from '@jest/globals';
import Database from 'better-sqlite3';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { resolveAuthSecret } from '../authSecret';

describe('auth secret at start (E60.6)', () => {
    const gen = () => 'generated';

    it('development makes one up when none is set', () => {
        expect(resolveAuthSecret({}, gen)).toEqual({ ok: true, secret: 'generated', generated: true });
        expect(resolveAuthSecret({ NODE_ENV: 'test', SWAYTRACE_AUTH_SECRET: 'short' }, gen))
            .toEqual({ ok: true, secret: 'short', generated: false });
    });

    it('production refuses a missing, blank or short secret', () => {
        expect(resolveAuthSecret({ NODE_ENV: 'production' }, gen).ok).toBe(false);
        expect(resolveAuthSecret({ NODE_ENV: 'production', SWAYTRACE_AUTH_SECRET: '   ' }, gen).ok).toBe(false);
        expect(resolveAuthSecret({ NODE_ENV: 'production', SWAYTRACE_AUTH_SECRET: 'tooshort' }, gen).ok).toBe(false);
        expect(resolveAuthSecret({ NODE_ENV: 'production', SWAYTRACE_AUTH_SECRET: 'x'.repeat(32) }, gen))
            .toEqual({ ok: true, secret: 'x'.repeat(32), generated: false });
    });

    it('the real server exits instead of starting in production without the secret', async () => {
        const dataDir = mkdtempSync(join(tmpdir(), 'swaytrace-ops-'));
        const env: Record<string, string | undefined> = { ...process.env, PORT: '3092', SWAYTRACE_DATA_DIR: dataDir, NODE_ENV: 'production' };
        delete env.SWAYTRACE_AUTH_SECRET;
        const proc = spawn('npx', ['ts-node', '--transpile-only', 'server.ts'], { cwd: process.cwd(), env, stdio: 'pipe' });
        let stderr = '';
        proc.stderr.on('data', (d) => { stderr += String(d); });
        const code = await new Promise<number | null>((resolve) => {
            const timer = setTimeout(() => { proc.kill('SIGTERM'); resolve(null); }, 25000);
            proc.once('exit', (c) => { clearTimeout(timer); resolve(c); });
        });
        rmSync(dataDir, { recursive: true, force: true });
        expect(code).toBe(1);
        expect(stderr).toContain('refusing to start in production: SWAYTRACE_AUTH_SECRET is not set');
    }, 30000);
});

describe('backup.sh (E60.6)', () => {
    it('packs a consistent copy of a database that is open and mid-write, plus the tracks', () => {
        const root = mkdtempSync(join(tmpdir(), 'swaytrace-backup-'));
        const dataDir = join(root, 'data');
        const backupDir = join(root, 'backups');
        const restored = join(root, 'restored');
        mkdirSync(join(dataDir, 'tracks'), { recursive: true });
        mkdirSync(restored);
        writeFileSync(join(dataDir, 'tracks', 'abc12345.json'), '{"name":"t"}');

        // A live WAL database: rows only in the -wal file, writer still open.
        const live = new Database(join(dataDir, 'sessions.db'));
        live.pragma('journal_mode = WAL');
        live.pragma('wal_autocheckpoint = 0');
        live.exec('CREATE TABLE t (n INTEGER)');
        const insert = live.prepare('INSERT INTO t VALUES (?)');
        for (let i = 0; i < 500; i++) insert.run(i);

        try {
            execFileSync('bash', ['scripts/deploy/backup.sh'], {
                env: { ...process.env, SWAYTRACE_DATA_DIR: dataDir, SWAYTRACE_BACKUP_DIR: backupDir },
                stdio: 'pipe',
            });
            const tarballs = readdirSync(backupDir).filter((f) => f.endsWith('.tar.gz'));
            expect(tarballs).toHaveLength(1);
            execFileSync('tar', ['-xzf', join(backupDir, tarballs[0]), '-C', restored]);

            // One self-contained file per database: no -wal / -shm to go stale.
            expect(readdirSync(restored).sort()).toEqual(['sessions.db', 'tracks']);
            expect(readdirSync(join(restored, 'tracks'))).toEqual(['abc12345.json']);
            const copy = new Database(join(restored, 'sessions.db'), { readonly: true });
            expect(copy.pragma('integrity_check', { simple: true })).toBe('ok');
            expect((copy.prepare('SELECT COUNT(*) AS c FROM t').get() as { c: number }).c).toBe(500);
            copy.close();
        } finally {
            live.close();
            rmSync(root, { recursive: true, force: true });
        }
    }, 30000);
});
