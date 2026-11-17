/**
 * E63.5 — the restore question is a dialog of the app with two answers.
 */
import { describe, expect, it } from '@jest/globals';
import React from 'react';
import { readFileSync } from 'fs';
import { join } from 'path';
import { renderToStaticMarkup } from 'react-dom/server';
import { MantineProvider } from '@mantine/core';
import { RestoreDraftBody } from '../react/RestoreDraftDialog';

const render = (el: React.ReactElement) =>
    renderToStaticMarkup(<MantineProvider forceColorScheme="dark">{el}</MantineProvider>);

describe('restore unsaved work question (E63.5)', () => {
    it('names the track and offers Restore unsaved work and Discard it', () => {
        const html = render(<RestoreDraftBody info={{ trackName: 'Snakes', savedAt: 1700000000000 }} onChoice={() => undefined} />);
        expect(html).toContain('Snakes');
        expect(html).toContain('Restore unsaved work');
        expect(html).toContain('Discard it');
    });

    it('is a Mantine dialog, never the browser confirm', () => {
        const src = readFileSync(join(__dirname, '../react/RestoreDraftDialog.tsx'), 'utf8');
        expect(src).toContain('Modal');
        expect(src).not.toMatch(/\bconfirm\(/);
    });
});
