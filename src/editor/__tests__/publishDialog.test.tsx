/**
 * S63.9 — Publish sits in the editor's action bar and asks in a dialog of
 * the app; the track manager's Publish leads to the same dialog.
 */
import { describe, expect, it, jest } from '@jest/globals';
import React from 'react';
import { readFileSync } from 'fs';
import { join } from 'path';
import { renderToStaticMarkup } from 'react-dom/server';
import { MantineProvider } from '@mantine/core';
import { ActionBar } from '../react/EditorChrome';
import { PublishDialogBody } from '../react/PublishDialog';
import type { EditorUICallbacks } from '../editorChromeTypes';
import type { EditorChromeState } from '../react/EditorChromeAdapter';
import type { PublishDialogState } from '../trackPublish';

const render = (el: React.ReactElement) =>
    renderToStaticMarkup(<MantineProvider forceColorScheme="dark">{el}</MantineProvider>);
const noop = (): void => undefined;
const body = (state: PublishDialogState) =>
    render(<PublishDialogBody state={state} onConfirm={noop} onSignIn={noop} onClose={noop} />);

describe('Publish in the editor (S63.9)', () => {
    it('the action bar has a Publish button', () => {
        const callbacks = new Proxy({}, { get: () => jest.fn() }) as unknown as EditorUICallbacks;
        const state = { saveDirty: false, canUndo: false, canRedo: false } as unknown as EditorChromeState;
        const html = render(
            <ActionBar state={state} callbacks={callbacks} onOpenHelp={noop} onCloseHelp={noop}
                onSidebarTabChange={noop} onOpenModelImport={noop} onCloseModelImport={noop} onConfirmAnswer={noop} onShowAdvancedChange={noop} />,
        );
        expect(html).toContain('data-testid="editor-publish"');
        expect(html).toContain('>Publish<');
    });

    it('ready: names the track and account, says moderation comes first, and the button says it saves', () => {
        const html = body({ step: 'ready', trackName: 'Snakes', accountName: 'Ana', saveFirst: true, updatesExisting: false, fromServer: false });
        expect(html).toContain('Snakes');
        expect(html).toContain('Ana');
        expect(html).toContain('A moderator checks every published track');
        expect(html).toContain('Save and publish');
    });

    it('sign-in: all four providers, in order (E65.6)', () => {
        const html = body({ step: 'sign-in', trackName: 'Snakes', providers: ['discord', 'github', 'google', 'apple'], saveFirst: false });
        expect([...html.matchAll(/Sign in with (\w+)/g)].map((m) => m[1])).toEqual(['Discord', 'GitHub', 'Google', 'Apple']);
        expect(html).toContain('data-testid="publish-signin-apple"');
    });

    it('sign-in: one button per provider', () => {
        const html = body({ step: 'sign-in', trackName: 'Snakes', providers: ['discord', 'github'], saveFirst: false });
        expect(html).toContain('Sign in with Discord');
        expect(html).toContain('Sign in with GitHub');
    });

    it('sign-in with no provider configured says publishing is not possible here', () => {
        const html = body({ step: 'sign-in', trackName: 'Snakes', providers: [], saveFirst: false });
        expect(html).toContain('Sign-in is not set up on this server');
    });

    it('done: shows the direct link', () => {
        const html = body({ step: 'done', trackName: 'Snakes', updated: false, link: 'https://game.example/?track=srv11111' });
        expect(html).toContain('https://game.example/?track=srv11111');
        expect(html).toContain('waits for a moderator');
    });

    it('is a dialog of the app, never the browser confirm or alert', () => {
        const src = readFileSync(join(__dirname, '../react/PublishDialog.tsx'), 'utf8');
        expect(src).toContain('Modal');
        expect(src).not.toMatch(/\b(confirm|alert|prompt)\(/);
    });

    it("the track manager's Publish opens the editor's publish dialog instead of uploading on its own", () => {
        const src = readFileSync(join(__dirname, '../../ui/TrackManagerOverlay.tsx'), 'utf8');
        expect(src).not.toContain('publishSharedTrack');
        expect(src).toContain('openEditor({ publish:');
    });
});
