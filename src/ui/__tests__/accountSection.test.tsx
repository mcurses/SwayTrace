/**
 * E65.6 / E65.7 — the Garage's sign-in block lists every provider the
 * server offers, and says so plainly when it offers none.
 */
import { describe, expect, it } from '@jest/globals';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MantineProvider } from '@mantine/core';
import { AccountSectionBody } from '../components/AccountSection';

const render = (el: React.ReactElement) =>
    renderToStaticMarkup(<MantineProvider forceColorScheme="dark">{el}</MantineProvider>);
const noop = (): void => undefined;

describe('Garage sign-in block (E65.6)', () => {
    it('shows a button for each of the four providers, in order, without the dev fake', () => {
        const html = render(<AccountSectionBody account={null} providers={['apple', 'fake', 'google', 'github', 'discord']} uploads={[]} onSignIn={noop} onSignOut={noop} />);
        const labels = [...html.matchAll(/Sign in with (\w+)/g)].map((m) => m[1]);
        expect(labels).toEqual(['Discord', 'GitHub', 'Google', 'Apple']);
        expect(html).toContain('data-testid="login-apple"');
        expect(html).not.toContain('login-fake');
    });

    it('signed in: shows the account name and no sign-in buttons', () => {
        const html = render(<AccountSectionBody account={{ id: 'a', provider: 'apple', displayName: 'Ana', avatarUrl: '', admin: false }} providers={['apple']} uploads={[]} onSignIn={noop} onSignOut={noop} />);
        expect(html).toContain('Ana');
        expect(html).not.toContain('Sign in with');
    });
});
