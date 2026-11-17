/**
 * E64.2 — one display font for HUD numbers, result headings and card titles.
 */
import { describe, expect, it } from '@jest/globals';
import React from 'react';
import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import { renderToStaticMarkup } from 'react-dom/server';
import { MantineProvider } from '@mantine/core';
import { appTheme } from '../theme';
import { DISPLAY_FONT } from '../fonts';
import TrackCard from '../components/TrackCard';

const SRC = join(__dirname, '..', '..');
const read = (f: string) => readFileSync(join(SRC, f), 'utf8');
const render = (el: React.ReactElement) =>
    renderToStaticMarkup(<MantineProvider theme={appTheme} forceColorScheme="dark">{el}</MantineProvider>);
const noop = (): void => undefined;

function sourcesUnder(dir: string): string[] {
    const out: string[] = [];
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const p = join(dir, entry.name);
        if (entry.isDirectory()) {
            if (entry.name !== '__tests__') out.push(...sourcesUnder(p));
        } else if (/\.tsx?$/.test(entry.name)) {
            out.push(p);
        }
    }
    return out;
}

describe('one display font (E64.2)', () => {
    it('the family is named in one place only', () => {
        const naming = [...sourcesUnder(join(SRC, 'ui')), ...sourcesUnder(join(SRC, 'render'))]
            .filter((f) => /Orbitron/.test(readFileSync(f, 'utf8')))
            .map((f) => f.slice(SRC.length + 1));
        expect(naming).toEqual(['ui/fonts.ts']);
    });

    it('the Mantine headings font is the display font', () => {
        expect(appTheme.headings?.fontFamily).toBe(DISPLAY_FONT);
    });

    it('HUD numbers and result headings use it', () => {
        for (const f of ['ui/components/RaceHUD.tsx', 'ui/components/BestLapDisplay.tsx', 'ui/components/LapGoal.tsx', 'ui/components/ControlsCard.tsx']) {
            expect({ f, uses: read(f).includes('DISPLAY_FONT') }).toEqual({ f, uses: true });
        }
        // The race clock, countdown and results heading are no longer plain monospace.
        const race = read('ui/components/RaceHUD.tsx');
        expect(race).not.toMatch(/fontFamily: 'monospace'/);
        expect(race).not.toMatch(/'700 26px monospace'/);
    });

    it('card titles use the headings font', () => {
        const html = render(<TrackCard id="t1" displayName="Mine" type="custom" isCurrent={false} thumbnail={undefined} onAction={noop} />);
        expect(html).toMatch(/font-family:var\(--mantine-font-family-headings\)[^>]*>Mine</);
        for (const f of ['ui/TrackManagerOverlay.tsx', 'ui/components/GarageSection.tsx']) {
            expect({ f, uses: read(f).includes('ff="heading"') }).toEqual({ f, uses: true });
        }
    });

    it('canvas popups build their font string once, from the display font', () => {
        const src = read('render/PopupRenderer.ts');
        expect(src).toContain("from '../ui/fonts'");
        expect(src).toMatch(/^const POPUP_FONT = `bold 28px \$\{DISPLAY_FONT\}`;$/m);
        expect(src).toContain('ctx.font = POPUP_FONT;');
    });
});
