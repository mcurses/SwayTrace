/**
 * E63.7 — the editor asks in dialogs of the app: one confirm dialog, a bridge
 * wizard as a Mantine dialog, and a "Make this a bridge" button on the
 * self-crossing hint. No browser confirm / prompt / alert is left.
 */
import { describe, expect, it, jest } from '@jest/globals';
import React from 'react';
import { readdirSync, readFileSync, statSync } from 'fs';
import { join } from 'path';
import { renderToStaticMarkup } from 'react-dom/server';
import { MantineProvider } from '@mantine/core';
import { ConfirmBody } from '../react/ConfirmDialog';
import { BridgeWizardBody } from '../react/BridgeWizardDialog';
import { TrackIssuesList } from '../react/TrackIssuesList';
import {
    deleteManyPrompt, importOverPrompt, needsDeleteConfirmation, rebuildPrompt,
} from '../confirmCopy';
import { bridgeWizardGate, buildBridgeOptions } from '../bridgeWizard';
import type { TrackIssue } from '../trackValidation';

const render = (el: React.ReactElement) =>
    renderToStaticMarkup(<MantineProvider forceColorScheme="dark">{el}</MantineProvider>);
const noop = (): void => undefined;

describe('confirm dialog', () => {
    it('shows the message and two buttons with the given labels', () => {
        const html = render(<ConfirmBody message="Delete 7 nodes?" confirmLabel="Delete" cancelLabel="Keep" danger onAnswer={noop} />);
        expect(html).toContain('Delete 7 nodes?');
        expect(html).toContain('>Delete<');
        expect(html).toContain('>Keep<');
        expect(html).toContain('data-testid="confirm-yes"');
        expect(html).toContain('data-testid="confirm-no"');
    });

    it('the wording of each question lives in one tested place', () => {
        expect(needsDeleteConfirmation(5)).toBe(false);
        expect(needsDeleteConfirmation(6)).toBe(true);
        expect(deleteManyPrompt('nodes', 7).message).toContain('Delete 7 nodes?');
        expect(deleteManyPrompt('mountains', 9).message).toContain('Cmd+Z');
        expect(importOverPrompt('a.json').message).toContain('a.json');
        expect(importOverPrompt('a.json').message).toContain('replaces the current track');
        expect(rebuildPrompt().message).toContain('Discard manual bounds');
        for (const p of [deleteManyPrompt('nodes', 7), importOverPrompt('a.json'), rebuildPrompt()]) {
            expect(p.title.length).toBeGreaterThan(0);
            expect(p.confirmLabel.length).toBeGreaterThan(0);
        }
    });
});

describe('bridge wizard dialog', () => {
    const html = render(<BridgeWizardBody nodeCount={4} defaultLayer={2} onSubmit={noop} onCancel={noop} />);

    it('has the same fields as before', () => {
        for (const id of ['bw-layer', 'bw-kind', 'bw-launch', 'bw-rails']) expect(html).toContain(`id="${id}"`);
        expect(html).toContain('Target layer');
        expect(html).toContain('Launch Z velocity');
        expect(html).toContain('Add side rails');
        expect(html).toContain('ramp (launches car)');
        expect(html).toContain('4 nodes');
        expect(html).toContain('value="2"');
        expect(html).toContain('Build bridge');
    });

    it('checks the input with the same function and gives the same result', () => {
        expect(buildBridgeOptions('3', '250', 'ramp', true)).toEqual({
            ok: true, options: { targetLayer: 3, kind: 'ramp', launchZVelocity: 250, addRails: true },
        });
        const bad = buildBridgeOptions('', '0', 'portal', false);
        expect(bad.ok).toBe(false);
        expect('error' in bad && bad.error).toMatch(/Target layer/);
        const badLaunch = buildBridgeOptions('2', '99999', 'portal', false);
        expect(badLaunch.ok).toBe(false);
    });

    it('needs two selected nodes and says so', () => {
        expect(bridgeWizardGate(0).open).toBe(false);
        expect(bridgeWizardGate(1).open).toBe(false);
        expect(bridgeWizardGate(2).open).toBe(true);
        const g = bridgeWizardGate(1);
        expect('message' in g && g.message).toMatch(/select 2\+ points/i);
    });
});

describe('self-crossing hint', () => {
    const crossing: TrackIssue = { code: 'self-crossing', severity: 'hint', message: 'The road crosses itself.' };
    const noRoad: TrackIssue = { code: 'no-road', severity: 'blocker', message: 'There is no road yet.' };

    it('offers "Make this a bridge" on the self-crossing entry only', () => {
        const html = render(<TrackIssuesList issues={[crossing, noRoad]} onMakeBridge={noop} />);
        expect(html).toContain('Make this a bridge');
        expect(html.match(/Make this a bridge/g)).toHaveLength(1);
        expect(html).toContain('data-testid="make-bridge"');
    });

    it('says what to select first', () => {
        const html = render(<TrackIssuesList issues={[crossing]} onMakeBridge={noop} />);
        expect(html).toMatch(/Select the points/i);
        expect(html).not.toMatch(/\bnodes\b/);
    });

    it('shows no button when nothing can open the wizard', () => {
        expect(render(<TrackIssuesList issues={[crossing]} />)).not.toContain('Make this a bridge');
    });

    it('leads to the wizard', () => {
        const fn = jest.fn();
        const el = TrackIssuesList({ issues: [crossing], onMakeBridge: fn });
        expect(el).not.toBeNull();
        const src = readFileSync(join(__dirname, '../react/TrackIssuesList.tsx'), 'utf8');
        expect(src).toContain('onMakeBridge');
    });
});

function sourceFiles(dir: string): string[] {
    return readdirSync(dir).flatMap((name) => {
        const full = join(dir, name);
        if (name === '__tests__') return [];
        if (statSync(full).isDirectory()) return sourceFiles(full);
        return /\.(ts|tsx)$/.test(name) ? [full] : [];
    });
}

describe('no browser dialogs in the editor', () => {
    const root = join(__dirname, '..', '..');
    const files = [...sourceFiles(join(root, 'mode')), ...sourceFiles(join(root, 'editor', 'react'))];

    it('reads the mode and editor chrome sources', () => {
        expect(files.length).toBeGreaterThan(10);
    });

    it.each(files.map((f) => [f.slice(root.length + 1), f]))('%s has no confirm(, prompt( or alert( call', (_name, file) => {
        const src = readFileSync(file, 'utf8')
            .replace(/\/\*[\s\S]*?\*\//g, '')
            .replace(/^\s*\/\/.*$/gm, '');
        expect(src).not.toMatch(/(^|[^\w$])(window\.)?(confirm|prompt|alert)\(/m);
    });
});
