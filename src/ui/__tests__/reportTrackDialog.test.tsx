/**
 * S63.9 — a community track can be reported to the moderators; the
 * question is a dialog of the app, and every server answer is said plainly.
 */
import { describe, expect, it } from '@jest/globals';
import React from 'react';
import { readFileSync } from 'fs';
import { join } from 'path';
import { renderToStaticMarkup } from 'react-dom/server';
import { MantineProvider } from '@mantine/core';
import { ReportTrackBody, reportOutcomeText } from '../components/ReportTrackDialog';

const render = (el: React.ReactElement) =>
    renderToStaticMarkup(<MantineProvider forceColorScheme="dark">{el}</MantineProvider>);
const noop = (): void => undefined;

describe('Report a community track (S63.9)', () => {
    it('asks first, naming the track', () => {
        const html = render(<ReportTrackBody trackName="Snakes" step={{ kind: 'ask' }} providers={[]} onReport={noop} onSignIn={noop} onClose={noop} />);
        expect(html).toContain('Snakes');
        expect(html).toContain('data-testid="report-send"');
        expect(html).toContain('Cancel');
    });

    it('not signed in: offers sign-in', () => {
        const html = render(<ReportTrackBody trackName="Snakes" step={{ kind: 'answer', outcome: { kind: 'sign-in' } }} providers={['discord']} onReport={noop} onSignIn={noop} onClose={noop} />);
        expect(html).toContain('Sign in to report');
        expect(html).toContain('Sign in with Discord');
    });

    it('not signed in: one button per provider the server offers, all four in order (E65.6)', () => {
        const html = render(<ReportTrackBody trackName="Snakes" step={{ kind: 'answer', outcome: { kind: 'sign-in' } }} providers={['apple', 'google', 'github', 'discord', 'fake']} onReport={noop} onSignIn={noop} onClose={noop} />);
        expect([...html.matchAll(/Sign in with (\w+)/g)].map((m) => m[1])).toEqual(['Discord', 'GitHub', 'Google', 'Apple']);
    });

    it('says plainly what each answer means', () => {
        expect(reportOutcomeText({ kind: 'reported', alreadyReported: false, quarantined: false })).toMatch(/moderators/);
        expect(reportOutcomeText({ kind: 'reported', alreadyReported: false, quarantined: true })).toMatch(/hidden from the community list/);
        expect(reportOutcomeText({ kind: 'reported', alreadyReported: true, quarantined: false })).toMatch(/reported this track before/);
        expect(reportOutcomeText({ kind: 'own-track' })).toMatch(/your own track/);
        expect(reportOutcomeText({ kind: 'gone' })).toMatch(/no longer on the server/);
        expect(reportOutcomeText({ kind: 'failed', reason: 'slow down' })).toBe('The server did not take the report: slow down');
        expect(reportOutcomeText({ kind: 'unreachable' })).toMatch(/Can't reach the track server/);
    });

    it('is a dialog of the app, and each community card has a Report action', () => {
        const src = readFileSync(join(__dirname, '../components/ReportTrackDialog.tsx'), 'utf8');
        expect(src).toContain('Modal');
        expect(src).not.toMatch(/\b(confirm|alert|prompt)\(/);
        const overlay = readFileSync(join(__dirname, '../TrackManagerOverlay.tsx'), 'utf8');
        expect(overlay).toContain('<ReportTrackDialog');
        // E64.3 moved the card into its own component; the overlay wires Report to the dialog.
        expect(overlay).toMatch(/<CommunityCard[\s\S]*onReport=\{\(\) => setReporting/);
        const card = readFileSync(join(__dirname, '../components/CommunityCard.tsx'), 'utf8');
        expect(card).toContain('data-testid="community-report"');
    });
});
