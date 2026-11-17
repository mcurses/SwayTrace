import { describe, expect, it } from '@jest/globals';
import { installAgent, wantsAgent } from '../installAgent';

const store = (v: string | null) => ({ getItem: () => v });

describe('the test API is only loaded where it is wanted (E62.3)', () => {
    it('is not wanted on the public site', () => {
        expect(wantsAgent({ hostname: 'swaytrace.example', search: '' }, store(null))).toBe(false);
        expect(wantsAgent({ hostname: 'swaytrace.example', search: '?room=abc' }, store(null))).toBe(false);
        expect(wantsAgent({ hostname: '192.168.1.20', search: '' }, store(null))).toBe(false);
    });

    it('is wanted on a local development host, which is where the browser probes run', () => {
        for (const hostname of ['localhost', '127.0.0.1', '[::1]']) {
            expect(wantsAgent({ hostname, search: '' }, store(null))).toBe(true);
        }
    });

    it('can be switched on anywhere with ?agent=1 or a stored switch', () => {
        expect(wantsAgent({ hostname: 'swaytrace.example', search: '?agent=1' }, store(null))).toBe(true);
        expect(wantsAgent({ hostname: 'swaytrace.example', search: '?room=x&agent=1' }, store(null))).toBe(true);
        expect(wantsAgent({ hostname: 'swaytrace.example', search: '?agent=0' }, store(null))).toBe(false);
        expect(wantsAgent({ hostname: 'swaytrace.example', search: '' }, store('1'))).toBe(true);
    });

    it('survives storage that throws (private mode)', () => {
        const broken = { getItem: () => { throw new Error('denied'); } };
        expect(wantsAgent({ hostname: 'swaytrace.example', search: '' }, broken)).toBe(false);
    });

    it('builds the test API once per game, however often it is asked', async () => {
        let built = 0;
        class Fake { constructor(public game: unknown) { built++; } }
        const load = async () => ({ default: Fake });
        const game = {};
        const target: Record<string, unknown> = {};
        await Promise.all([installAgent(game, { target, wanted: true, load }), installAgent(game, { target, wanted: true, load })]);
        await installAgent(game, { target, wanted: true, load });
        expect(built).toBe(1);
        expect((target.__SWAYTRACE_AGENT__ as Fake).game).toBe(game);
    });

    it('does not even load the code when it is not wanted', async () => {
        let loaded = 0;
        const target: Record<string, unknown> = {};
        await installAgent({}, { target, wanted: false, load: async () => { loaded++; return { default: class { } }; } });
        expect(loaded).toBe(0);
        expect(target.__SWAYTRACE_AGENT__).toBeUndefined();
    });
});
