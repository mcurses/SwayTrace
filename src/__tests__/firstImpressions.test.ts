/**
 * E61.1 — what a stranger reads matches what the game is.
 */
import { describe, expect, it } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(__dirname, '..', '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8');

describe('name, language and written controls (E61.1)', () => {
    it('the page is titled SwayTrace and declares its language', () => {
        const html = read('src/index.html');
        expect(html).toMatch(/<title>SwayTrace<\/title>/);
        expect(html).toMatch(/<html lang="en">/);
    });

    it('no player-facing text still uses the old name', () => {
        expect(read('src/index.html')).not.toContain('Prism Overdrive');
        expect(read('src/ui/components/PortraitHint.tsx')).not.toContain('Prism Overdrive');
    });

    it('README and the playtest post do not promise keys the game does not have', () => {
        // Steering is on the arrow keys only; boost fires on its own (no key).
        for (const file of ['README.md', 'agent-docs/playtest-post.md']) {
            const text = read(file);
            expect(text).not.toMatch(/WASD/i);
            expect(text).not.toMatch(/`W` or `Shift/);
        }
    });
});
