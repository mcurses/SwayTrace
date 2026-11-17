/**
 * E64.1 — one dark theme for cards and pills.
 */
import { describe, expect, it } from '@jest/globals';
import React from 'react';
import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import { renderToStaticMarkup } from 'react-dom/server';
import { MantineProvider } from '@mantine/core';
import { appTheme, tokens } from '../theme';
import TrackCard from '../components/TrackCard';
import ControlsCard from '../components/ControlsCard';
import LapGoal from '../components/LapGoal';
import Pill from '../components/Pill';

const render = (el: React.ReactElement) =>
    renderToStaticMarkup(<MantineProvider theme={appTheme} forceColorScheme="dark">{el}</MantineProvider>);
const noop = (): void => undefined;
const noEvents = { on: () => noop };
const SRC = join(__dirname, '..', '..');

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

describe('one theme for both React roots (E64.1)', () => {
    it('the menu and the editor providers both use appTheme', () => {
        for (const f of ['ui/mount.tsx', 'editor/react/EditorChromeAdapter.tsx']) {
            const src = readFileSync(join(SRC, f), 'utf8');
            expect(src).toMatch(/<MantineProvider theme=\{appTheme\} forceColorScheme="dark">/);
        }
    });
});

describe('one pill (E64.1)', () => {
    it('no UI file draws its own Badge; pills go through Pill', () => {
        const offenders = [...sourcesUnder(join(SRC, 'ui')), ...sourcesUnder(join(SRC, 'editor', 'react'))]
            .filter((f) => !f.endsWith('Pill.tsx'))
            .filter((f) => /<Badge[\s>]/.test(readFileSync(f, 'utf8')));
        expect(offenders).toEqual([]);
    });

    it('a pill is light and round, coloured by its tone', () => {
        const html = render(<Pill tone="community">community</Pill>);
        expect(html).toContain('data-pill="community"');
        expect(html).toContain('data-variant="light"');
        expect(html).toContain('--badge-radius:var(--mantine-radius-xl)');
    });

    it('track card pills say yours / built-in / driving now by tone', () => {
        const own = render(<TrackCard id="t1" displayName="Mine" type="custom" isCurrent thumbnail={undefined} onAction={noop} />);
        expect(own).toContain('data-pill="accent"');
        expect(own).toContain('data-pill="good"');
        const builtin = render(<TrackCard id="t2" displayName="Stock" type="builtin" isCurrent={false} thumbnail={undefined} onAction={noop} />);
        expect(builtin).toContain('data-pill="neutral"');
        expect(builtin).not.toContain('data-pill="good"');
    });
});

describe('hand-styled cards take the card tokens (E64.1)', () => {
    it('the first-run card', () => {
        const html = render(<ControlsCard events={undefined} device="keyboard" storage={null} />);
        expect(html).toContain(`background:${tokens.cardBg}`);
        expect(html).toContain(`border:${tokens.border}`);
        expect(html).toContain(`border-radius:${tokens.radius}px`);
    });

    it('the lap result', () => {
        const html = render(
            <LapGoal events={noEvents} lap={{ best: 60000, last: 60000, current: 10 }}
                initialResult={{ lapMs: 61000, prevBestMs: 60000 }} />);
        expect(html).toContain(`background:${tokens.cardBg}`);
        expect(html).toContain(`border-radius:${tokens.radius}px`);
    });

    it('race HUD, leaderboard and toasts use the tokens, not their own literals', () => {
        for (const f of ['RaceHUD.tsx', 'LeaderboardPanel.tsx', 'MultiplayerToasts.tsx', 'ConnectionStatus.tsx']) {
            const src = readFileSync(join(SRC, 'ui', 'components', f), 'utf8');
            expect({ f, usesTokens: src.includes('tokens.') }).toEqual({ f, usesTokens: true });
            expect({ f, ownBlack: /background: 'rgba\([0-3]?\d,\s*[0-3]?\d,\s*[0-3]?\d,/.test(src) }).toEqual({ f, ownBlack: false });
        }
    });
});
