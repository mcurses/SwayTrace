/**
 * E63.6 — the editor's action bar has Test (not Play) and a visible Exit;
 * the exit question offers Save and exit, Discard and exit, Stay, in a
 * dialog of the app.
 */
import { describe, expect, it, jest } from '@jest/globals';
import React from 'react';
import { readFileSync } from 'fs';
import { join } from 'path';
import { renderToStaticMarkup } from 'react-dom/server';
import { MantineProvider } from '@mantine/core';
import { ActionBar } from '../react/EditorChrome';
import { ExitEditorBody } from '../react/ExitEditorDialog';
import type { EditorUICallbacks } from '../editorChromeTypes';
import type { EditorChromeState } from '../react/EditorChromeAdapter';

const render = (el: React.ReactElement) =>
    renderToStaticMarkup(<MantineProvider forceColorScheme="dark">{el}</MantineProvider>);

const callbacks = new Proxy({}, { get: () => jest.fn() }) as unknown as EditorUICallbacks;
const state = { saveDirty: true, canUndo: false, canRedo: false } as unknown as EditorChromeState;
const noop = (): void => undefined;

describe('editor action bar (E63.6)', () => {
    const html = render(
        <ActionBar state={state} callbacks={callbacks} onOpenHelp={noop} onCloseHelp={noop}
            onSidebarTabChange={noop} onOpenModelImport={noop} onCloseModelImport={noop} onConfirmAnswer={noop} onShowAdvancedChange={noop} />,
    );

    it('has Test and Exit, and no Play', () => {
        expect(html).toContain('data-testid="editor-test"');
        expect(html).toContain('>Test<');
        expect(html).toContain('data-testid="editor-exit"');
        expect(html).toContain('>Exit<');
        expect(html).not.toContain('>Play<');
    });
});

describe('exit question (E63.6)', () => {
    it('names the track and offers save, discard and stay', () => {
        const html = render(<ExitEditorBody trackName="Snakes" onChoice={noop} />);
        expect(html).toContain('Snakes');
        expect(html).toContain('Save and exit');
        expect(html).toContain('Discard and exit');
        expect(html).toContain('Stay');
    });

    it('is a dialog of the app, never the browser confirm', () => {
        const src = readFileSync(join(__dirname, '../react/ExitEditorDialog.tsx'), 'utf8');
        expect(src).toContain('Modal');
        expect(src).not.toMatch(/\bconfirm\(/);
    });
});
