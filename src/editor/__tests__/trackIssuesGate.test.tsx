/**
 * E63.3 (second half) — the editor shows what is wrong with the track in
 * plain words, recomputed when the track changes; Test (and later Publish)
 * refuses a track with nothing to drive on and says why.
 */
import { describe, expect, it, jest } from '@jest/globals';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MantineProvider } from '@mantine/core';
import { Serializer } from '../Serializer';
import type { TrackBundle } from '../EditorState';
import { drivableRefusal, TrackIssuesCache } from '../trackIssuesGate';
import { TrackIssuesList } from '../react/TrackIssuesList';
import type { TrackIssue } from '../trackValidation';

function emptyBundle(): TrackBundle {
    return { ...Serializer.createEmptyBundle(), id: 'custom_x', name: 'X' };
}

function triangle(): TrackBundle {
    const b = emptyBundle();
    b.centerPath = [{ id: 'a', x: 0, y: 0 }, { id: 'b', x: 100, y: 0 }, { id: 'c', x: 50, y: 80 }] as TrackBundle['centerPath'];
    return b;
}

describe('drivableRefusal', () => {
    it('refuses a track with no road and says why', () => {
        const reason = drivableRefusal(emptyBundle());
        expect(reason).not.toBeNull();
        expect(reason).toMatch(/no road/i);
    });

    it('lets hints through: a road without a start line can be driven', () => {
        const b = triangle();
        expect(b.finishLine).toBeFalsy();
        expect(drivableRefusal(b)).toBeNull();
    });
});

describe('TrackIssuesCache', () => {
    it('recomputes only when the track changed', () => {
        const validate = jest.fn((b: TrackBundle): TrackIssue[] =>
            b.centerPath.length ? [] : [{ code: 'no-road', severity: 'blocker', message: 'none' }]);
        const cache = new TrackIssuesCache(validate);
        const b = emptyBundle();
        expect(cache.issuesFor(b, 1)).toHaveLength(1);
        expect(cache.issuesFor(b, 1)).toHaveLength(1);
        expect(validate).toHaveBeenCalledTimes(1);
        expect(cache.issuesFor(triangle(), 2)).toHaveLength(0);
        expect(validate).toHaveBeenCalledTimes(2);
    });

    it('reports whether the list changed, so the chrome is only told on a change', () => {
        const cache = new TrackIssuesCache();
        cache.issuesFor(emptyBundle(), 1);
        expect(cache.changed()).toBe(true);
        cache.issuesFor(emptyBundle(), 2);
        expect(cache.changed()).toBe(false);
        cache.issuesFor(triangle(), 3);
        expect(cache.changed()).toBe(true);
    });
});

describe('TrackIssuesList', () => {
    const render = (issues: TrackIssue[]) =>
        renderToStaticMarkup(<MantineProvider forceColorScheme="dark"><TrackIssuesList issues={issues} /></MantineProvider>);

    it('shows each issue as plain text', () => {
        const html = render([
            { code: 'no-road', severity: 'blocker', message: 'There is no road yet.' },
            { code: 'no-start-line', severity: 'hint', message: 'No start line placed.' },
        ]);
        expect(html).toContain('There is no road yet.');
        expect(html).toContain('No start line placed.');
        expect(html).toContain('data-testid="track-issues"');
    });

    it('shows nothing when the track is fine', () => {
        expect(render([])).not.toContain('track-issues');
    });
});
