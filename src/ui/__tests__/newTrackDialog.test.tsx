/**
 * E63.2 — "New track" asks how to start, opens the start in the editor and
 * stores nothing until the creator saves.
 */
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import React from 'react';
import { readFileSync } from 'fs';
import { join } from 'path';
import { renderToStaticMarkup } from 'react-dom/server';
import { MantineProvider } from '@mantine/core';
import { NewTrackBody } from '../components/NewTrackDialog';
import { openNewTrack } from '../trackManagerActions';
import type { TrackBundle } from '../../editor/EditorState';

class FakeStorage {
    data = new Map<string, string>();
    get length(): number { return this.data.size; }
    key(i: number): string | null { return [...this.data.keys()][i] ?? null; }
    getItem(k: string): string | null { return this.data.has(k) ? this.data.get(k)! : null; }
    setItem(k: string, v: string): void { this.data.set(k, v); }
    removeItem(k: string): void { this.data.delete(k); }
}

const g = globalThis as unknown as { localStorage?: unknown };
let storage: FakeStorage;
beforeEach(() => { storage = new FakeStorage(); g.localStorage = storage; });
afterEach(() => { delete g.localStorage; });

const source = { background: 'desert', mapSize: { width: 600, height: 600 }, bounds: [[[0, 0], [60, 0], [60, 60]]] };

describe('openNewTrack', () => {
    it.each([
        [{ kind: 'empty' as const }],
        [{ kind: 'loop' as const }],
        [{ kind: 'builtin' as const, track: source, displayName: 'Desert' }],
    ])('opens %j in the editor as a draft and stores nothing', (choice) => {
        const openEditor = jest.fn<(t: { draft: TrackBundle }) => void>();
        openNewTrack(choice, openEditor);
        expect(openEditor).toHaveBeenCalledTimes(1);
        expect(openEditor.mock.calls[0][0].draft.id).toMatch(/^custom_/);
        expect(storage.data.size).toBe(0);
    });
});

describe('NewTrackBody', () => {
    const html = renderToStaticMarkup(
        <MantineProvider forceColorScheme="dark">
            <NewTrackBody builtins={[{ id: 'desert', displayName: 'Desert' }]} onCreate={() => undefined} onCancel={() => undefined} />
        </MantineProvider>,
    );

    it('offers an empty track, a ready-made loop and a copy of a built-in track', () => {
        expect(html).toContain('data-testid="new-track-empty"');
        expect(html).toContain('data-testid="new-track-loop"');
        expect(html).toContain('data-testid="new-track-builtin"');
        expect(html).toContain('Empty track');
        expect(html).toContain('Simple loop');
        expect(html).toContain('Copy of a built-in track');
        expect(html).toContain('data-testid="new-track-create"');
    });
});

describe('track manager', () => {
    const src = readFileSync(join(__dirname, '../TrackManagerOverlay.tsx'), 'utf8');
    const body = (name: string): string => {
        const start = src.indexOf(`function ${name}(`);
        const next = src.indexOf('\n    async function ', start + 1);
        const next2 = src.indexOf('\n    function ', start + 1);
        const end = Math.min(...[next, next2].filter(i => i > 0));
        return src.slice(start, end);
    };

    it('opens new tracks and copies of built-in tracks without saving them first', () => {
        expect(body('handleOpenInEditor')).not.toContain('saveOrThrow');
        expect(src).toContain('NewTrackDialog');
    });
});
