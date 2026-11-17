/**
 * E64.3 — cards can be reached with Tab and used with Enter or Space.
 */
import { describe, expect, it, jest } from '@jest/globals';
import React from 'react';
import { readFileSync } from 'fs';
import { join } from 'path';
import { renderToStaticMarkup } from 'react-dom/server';
import { MantineProvider } from '@mantine/core';
import { appTheme, tokens } from '../theme';
import { cardActivation, type CardKeyEvent } from '../cardActivation';
import TrackCard from '../components/TrackCard';
import CommunityCard from '../components/CommunityCard';
import CarCard from '../components/CarCard';
import ControlsCard from '../components/ControlsCard';

const render = (el: React.ReactElement) =>
    renderToStaticMarkup(<MantineProvider theme={appTheme} forceColorScheme="dark">{el}</MantineProvider>);
const noop = (): void => undefined;

/** The opening tag of the element carrying `data-testid="<id>"`. */
function tagOf(html: string, testid: string): string {
    const at = html.indexOf(`data-testid="${testid}"`);
    expect(at).toBeGreaterThan(-1);
    const start = html.lastIndexOf('<', at);
    return html.slice(start, html.indexOf('>', at) + 1);
}

/**
 * A typed stand-in for a key press. `fromInnerControl` makes the key come
 * from a child (the card's menu, a Report button) instead of the card itself.
 */
function fakeKeyEvent(k: string, opts: { fromInnerControl?: boolean } = {}): CardKeyEvent & { preventDefault: jest.Mock<() => void> } {
    const card = new EventTarget();
    const target = opts.fromInnerControl ? new EventTarget() : card;
    return { key: k, target, currentTarget: card, preventDefault: jest.fn<() => void>() };
}

describe('cardActivation (E64.3)', () => {
    it('makes an element a focusable button with the theme focus ring', () => {
        const p = cardActivation('Play Oval', noop);
        expect(p).toMatchObject({ role: 'button', tabIndex: 0, 'aria-label': 'Play Oval', className: tokens.focusClass });
    });

    it('Enter and Space run the action; other keys and keys from inner controls do not', () => {
        const run = jest.fn();
        const p = cardActivation('x', run);
        const enter = fakeKeyEvent('Enter');
        p.onKeyDown(enter);
        expect(enter.preventDefault).toHaveBeenCalled();
        p.onKeyDown(fakeKeyEvent(' '));
        p.onKeyDown(fakeKeyEvent('a'));
        p.onKeyDown(fakeKeyEvent('Enter', { fromInnerControl: true }));
        expect(run).toHaveBeenCalledTimes(2);
    });

    it('a card that cannot be used is announced as disabled and left out of the Tab order', () => {
        const p = cardActivation('x', noop, { disabled: true });
        expect(p).toMatchObject({ tabIndex: -1, 'aria-disabled': true });
        const run = jest.fn();
        cardActivation('x', run, { disabled: true }).onKeyDown(fakeKeyEvent('Enter'));
        expect(run).not.toHaveBeenCalled();
    });
});

describe('keyboard-reachable cards (E64.3)', () => {
    it('a track card plays from the keyboard, and its menu stays a separate button', () => {
        const html = render(<TrackCard id="t1" displayName="Oval" type="custom" isCurrent={false} thumbnail={undefined} onAction={noop} />);
        const play = tagOf(html, 'track-play-t1');
        expect(play).toContain('role="button"');
        expect(play).toContain('tabindex="0"');
        expect(play).toContain('aria-label="Play Oval"');
        expect(play).toContain(tokens.focusClass);
        expect(play).toContain('outline-offset:-3px'); // inside the card's clipped edge
        expect(tagOf(html, 'track-menu-t1')).toMatch(/^<button/);
    });

    it('a community card downloads from the keyboard, and Report stays its own button', () => {
        const html = render(<CommunityCard name="Hairpins" authorName="ana" createdAt={0} onOpen={noop} onReport={noop} />);
        const card = tagOf(html, 'community-card');
        expect(card).toContain('role="button"');
        expect(card).toContain('tabindex="0"');
        expect(card).toContain('aria-label="Download and drive Hairpins"');
        expect(tagOf(html, 'community-report')).toMatch(/^<button/);
    });

    it('a car card picks from the keyboard and says whether it is the chosen one', () => {
        const html = render(<CarCard name="drifter" speed={50} grip={50} selected={false} disabled={false} onPick={noop} />);
        const card = tagOf(html, 'car-card-drifter');
        expect(card).toContain('role="button"');
        expect(card).toContain('tabindex="0"');
        expect(card).toContain('aria-label="Drive drifter"');
        expect(card).toContain('aria-pressed="false"');
        const chosen = tagOf(render(<CarCard name="drifter" speed={50} grip={50} selected disabled={false} onPick={noop} />), 'car-card-drifter');
        expect(chosen).toContain('aria-pressed="true"');
        const locked = tagOf(render(<CarCard name="drifter" speed={50} grip={50} selected={false} disabled onPick={noop} />), 'car-card-drifter');
        expect(locked).toContain('tabindex="-1"');
        expect(locked).toContain('aria-disabled="true"');
    });

    it("the first-run card's button shows the theme focus ring", () => {
        const html = render(<ControlsCard events={undefined} device="keyboard" storage={null} />);
        const btn = tagOf(html, 'controls-card-dismiss');
        expect(btn).toMatch(/^<button/);
        expect(btn).toContain(tokens.focusClass);
    });

    it('the garage and the community list use these cards', () => {
        const src = (f: string) => readFileSync(join(__dirname, '..', f), 'utf8');
        expect(src('components/GarageSection.tsx')).toContain('<CarCard');
        expect(src('TrackManagerOverlay.tsx')).toContain('<CommunityCard');
    });
});
