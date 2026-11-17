/**
 * E63.1 — the track manager has three toolbar actions; everything that
 * acts on one track lives in that track's own menu; rename and delete
 * ask in dialogs of the app.
 */
import { describe, expect, it } from '@jest/globals';
import React from 'react';
import { readFileSync } from 'fs';
import { join } from 'path';
import { renderToStaticMarkup } from 'react-dom/server';
import { MantineProvider } from '@mantine/core';
import { TOOLBAR_ACTIONS, cleanTrackName, trackMenuActions } from '../trackManagerActions';
import TrackManagerToolbar from '../components/TrackManagerToolbar';
import TrackCard from '../components/TrackCard';
import { DeleteTrackBody, RenameTrackBody } from '../components/TrackDialogs';

const render = (el: React.ReactElement) =>
    renderToStaticMarkup(<MantineProvider forceColorScheme="dark">{el}</MantineProvider>);
const noop = (): void => undefined;

describe('track manager toolbar (E63.1)', () => {
    it('has exactly three actions: new, import, browse', () => {
        expect(TOOLBAR_ACTIONS.map((a) => a.id)).toEqual(['new', 'import', 'browse']);
        const html = render(<TrackManagerToolbar onAction={noop} />);
        expect(html.match(/<button/g)?.length).toBe(3);
        for (const a of TOOLBAR_ACTIONS) expect(html).toContain(a.label);
    });
});

describe('per-track menu (E63.1)', () => {
    it('a track of your own gets every single-track action, delete last', () => {
        expect(trackMenuActions('custom').map((a) => a.id))
            .toEqual(['play', 'edit', 'rename', 'duplicate', 'publish', 'export', 'delete']);
    });

    it('a built-in track cannot be renamed, published or deleted; editing makes a copy', () => {
        const actions = trackMenuActions('builtin');
        expect(actions.map((a) => a.id)).toEqual(['play', 'edit', 'export']);
        expect(actions.find((a) => a.id === 'edit')?.label).toBe('Edit a copy');
    });

    it('a card shows the name, its kind and a menu button named after the track', () => {
        const html = render(
            <TrackCard id="custom_1" displayName="Snakes" type="custom" isCurrent thumbnail={undefined} onAction={noop} />,
        );
        expect(html).toContain('Snakes');
        expect(html).toContain('aria-label="Actions for Snakes"');
        expect(html).toContain('data-testid="track-card-custom_1"');
        expect(html).toContain('driving now');
    });
});

describe('rename and delete dialogs (E63.1)', () => {
    it('the rename dialog shows the current name and the delete dialog names the track', () => {
        expect(render(<RenameTrackBody currentName="Snakes" onSubmit={noop} onCancel={noop} />)).toContain('value="Snakes"');
        const del = render(<DeleteTrackBody displayName="Snakes" onConfirm={noop} onCancel={noop} />);
        expect(del).toContain('Delete &quot;Snakes&quot;? This cannot be undone.');
    });

    it('a new name is trimmed; empty or unchanged names are refused', () => {
        expect(cleanTrackName('  Loop two ', 'Snakes')).toBe('Loop two');
        expect(cleanTrackName('   ', 'Snakes')).toBeNull();
        expect(cleanTrackName('Snakes ', 'Snakes')).toBeNull();
    });

    it('the track manager no longer uses the browser prompt or confirm', () => {
        const src = readFileSync(join(__dirname, '..', 'TrackManagerOverlay.tsx'), 'utf8');
        expect(src).not.toMatch(/[^a-zA-Z.]prompt\(/);
        expect(src).not.toMatch(/[^a-zA-Z.]confirm\(/);
    });
});
