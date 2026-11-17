/**
 * E61.3 — the offline indicator.
 */
import { describe, expect, it } from '@jest/globals';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { nextConnectionState, offlineText } from '../connectionBanner';
import ConnectionStatus from '../components/ConnectionStatus';

describe('offline indicator (E61.3)', () => {
    it('shows nothing while connected or before the first attempt has failed', () => {
        expect(nextConnectionState(null, { kind: 'connected' })).toBeNull();
        expect(renderToStaticMarkup(<ConnectionStatus events={undefined} />)).toBe('');
    });

    it('goes offline on a drop and on a failed attempt, and counts retries', () => {
        const dropped = nextConnectionState(null, { kind: 'disconnected' });
        expect(dropped).toEqual({ attempt: 0 });
        const retry = nextConnectionState(dropped, { kind: 'reconnecting', attempt: 3 });
        expect(retry).toEqual({ attempt: 3 });
        // A never-connected page (no server at all) goes offline on its first failed attempt.
        expect(nextConnectionState(null, { kind: 'reconnecting', attempt: 1 })).toEqual({ attempt: 1 });
        // A later drop notice does not reset the retry count.
        expect(nextConnectionState(retry, { kind: 'disconnected' })).toEqual({ attempt: 3 });
    });

    it('clears when the connection is back, also after a first connect that needed retries', () => {
        expect(nextConnectionState({ attempt: 4 }, { kind: 'connected' })).toBeNull();
    });

    it('says that driving still works', () => {
        expect(offlineText({ attempt: 0 })).toMatch(/offline/i);
        expect(offlineText({ attempt: 0 })).toMatch(/keep driving/i);
        expect(offlineText({ attempt: 3 })).toContain('try 3');
        const html = renderToStaticMarkup(<ConnectionStatus events={undefined} initial={{ attempt: 2 }} />);
        expect(html).toContain('data-testid="connection-status"');
        expect(html).toMatch(/Offline/);
    });
});
