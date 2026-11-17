import { describe, expect, it } from '@jest/globals';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import TouchControls from '../components/TouchControls';
import type { InputController } from '../../InputController';

describe('TouchControls — the steering control is drawn before the first touch (E61.6)', () => {
    const input = { setAnalog: () => undefined } as unknown as InputController;
    const html = renderToStaticMarkup(<TouchControls inputController={input} />);

    it('shows a resting stick with a label', () => {
        expect(html).toContain('data-testid="joy-rest"');
        expect(html).toMatch(/Steer/);
    });

    it('the resting stick does not take touches away from the steering zone', () => {
        const rest = /<div[^>]*data-testid="joy-rest"[^>]*>/.exec(html)?.[0] ?? '';
        expect(rest).toContain('pointer-events:none');
        expect(html).toContain('data-testid="joy-zone"');
    });

    it('no live stick is drawn until a touch', () => {
        expect(html).not.toContain('data-testid="joy-base"');
    });
});
