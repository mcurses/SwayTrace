import { resolveFrameRoom } from '../frameRouting';
import { describe, expect, it } from '@jest/globals';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { resolveClientIp } from '../clientIp';
import { parseOriginList, pickReturnOrigin } from '../returnOrigin';
import { writeFileAtomic } from '../atomicWrite';
import { LogLimiter } from '../logLimiter';
import { debugLogEnabled } from '../debugLogFlag';

describe('E60.1 resolveClientIp', () => {
    it('ignores X-Forwarded-For from a direct (non-proxy) peer', () => {
        expect(resolveClientIp('203.0.113.9', '1.2.3.4')).toBe('203.0.113.9');
    });
    it('takes the right-most entry behind the local proxy', () => {
        expect(resolveClientIp('127.0.0.1', '6.6.6.6, 7.7.7.7, 203.0.113.9')).toBe('203.0.113.9');
        expect(resolveClientIp('::ffff:127.0.0.1', 'spoofed, 198.51.100.4')).toBe('198.51.100.4');
    });
    it('falls back to the socket address without a usable header', () => {
        expect(resolveClientIp('127.0.0.1', undefined)).toBe('127.0.0.1');
        expect(resolveClientIp('::1', ' , ')).toBe('::1');
        expect(resolveClientIp(undefined, '1.2.3.4')).toBe('unknown');
    });
});

describe('E60.1 pickReturnOrigin', () => {
    const own = 'https://cars.example';
    it('accepts the own origin and allowlisted origins', () => {
        expect(pickReturnOrigin('https://cars.example/some/path?x=1', own, [])).toBe(own);
        expect(pickReturnOrigin('http://localhost:9000/', own, ['http://localhost:9000'])).toBe('http://localhost:9000');
    });
    it('sends everything else back to the own origin', () => {
        expect(pickReturnOrigin('https://evil.example', own, [])).toBe(own);
        expect(pickReturnOrigin('https://cars.example.evil.example', own, [])).toBe(own);
        expect(pickReturnOrigin('javascript:alert(1)', own, [])).toBe(own);
        expect(pickReturnOrigin(undefined, own, [])).toBe(own);
        expect(pickReturnOrigin('http://cars.example', own, [])).toBe(own);
    });
    it('parses an origin list, dropping junk', () => {
        expect(parseOriginList('http://localhost:9000/x, nope, https://a.example'))
            .toEqual(['http://localhost:9000', 'https://a.example']);
        expect(parseOriginList(undefined)).toEqual([]);
    });
});

describe('E60.1 writeFileAtomic', () => {
    it('replaces the file and leaves no temp file behind', () => {
        const dir = mkdtempSync(join(tmpdir(), 'swaytrace-atomic-'));
        try {
            const dest = join(dir, 'a.json');
            writeFileAtomic(dest, 'one');
            writeFileAtomic(dest, 'two');
            expect(readFileSync(dest, 'utf8')).toBe('two');
            expect(readdirSync(dir)).toEqual(['a.json']);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });
    it('throws and cleans up when the target directory is missing', () => {
        const dir = mkdtempSync(join(tmpdir(), 'swaytrace-atomic-'));
        try {
            expect(() => writeFileAtomic(join(dir, 'missing', 'a.json'), 'x')).toThrow();
            expect(existsSync(join(dir, 'missing'))).toBe(false);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });
});

describe('E60.1 LogLimiter', () => {
    it('lets a few lines through per window and reports what it swallowed', () => {
        const lim = new LogLimiter(2, 1000);
        expect(lim.take('ws', 0)).toEqual({ suppressed: 0 });
        expect(lim.take('ws', 10)).toEqual({ suppressed: 0 });
        expect(lim.take('ws', 20)).toBeNull();
        expect(lim.take('ws', 30)).toBeNull();
        expect(lim.take('other', 30)).toEqual({ suppressed: 0 });
        expect(lim.take('ws', 1000)).toEqual({ suppressed: 2 });
    });
});

describe('E60.1 debugLogEnabled', () => {
    it('is off in production unless switched on, on elsewhere unless switched off', () => {
        expect(debugLogEnabled({ NODE_ENV: 'production' })).toBe(false);
        expect(debugLogEnabled({ NODE_ENV: 'production', SWAYTRACE_DEBUG_LOG: '1' })).toBe(true);
        expect(debugLogEnabled({ NODE_ENV: 'test' })).toBe(true);
        expect(debugLogEnabled({})).toBe(true);
        expect(debugLogEnabled({ SWAYTRACE_DEBUG_LOG: '0' })).toBe(false);
    });
});

describe('E60.3 resolveFrameRoom', () => {
    const members: Record<string, string[]> = { roomA: ['alice', 'bob'] };
    const isMember = (room: string, session: string) => (members[room] ?? []).includes(session);

    it('gives a member the room it names', () => {
        expect(resolveFrameRoom('alice', 'roomA', isMember)).toBe('roomA');
    });

    it('keeps everyone else in their private session', () => {
        expect(resolveFrameRoom('mallory', 'roomA', isMember)).toBe('mallory');
        expect(resolveFrameRoom('mallory', 'alice', isMember)).toBe('mallory');
        expect(resolveFrameRoom('mallory', 'no-such-room', isMember)).toBe('mallory');
        expect(resolveFrameRoom('mallory', '', isMember)).toBe('mallory');
        expect(resolveFrameRoom('mallory', undefined, isMember)).toBe('mallory');
        expect(resolveFrameRoom('alice', 'alice', isMember)).toBe('alice');
    });
});
