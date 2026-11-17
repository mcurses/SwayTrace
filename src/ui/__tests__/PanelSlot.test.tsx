/**
 * E32.1 — PanelSlot anchors/stacking/pointer-events.
 *
 * Project has no React testing library; we use react-dom/server to
 * render to an HTML string then assert structure via regex / counts.
 * That's enough for a layout primitive — visual behavior is verified
 * via the manual smoke at the end of the epic.
 */

import { describe, expect, it } from '@jest/globals';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { PanelSlot, PanelAnchor } from '../PanelSlot';

const ALL_ANCHORS: PanelAnchor[] = ['TL', 'TC', 'TR', 'ML', 'MR', 'BL', 'BC', 'BR'];

function render(slot: React.ReactElement): string {
    return renderToStaticMarkup(slot);
}

describe('PanelSlot', () => {
    it('renders a fixed outer container with the anchor as data attribute', () => {
        for (const anchor of ALL_ANCHORS) {
            const html = render(<PanelSlot anchor={anchor}><span>x</span></PanelSlot>);
            expect(html).toContain(`data-panel-slot="${anchor}"`);
            expect(html).toMatch(/position:\s*fixed/);
        }
    });

    it('outer container has pointer-events: none, child wrapper has auto', () => {
        const html = render(<PanelSlot anchor="TR"><span>x</span></PanelSlot>);
        // Outer slot must not catch input.
        expect(html).toMatch(/pointer-events:\s*none/);
        // Inner wrapper around the child opts back in.
        expect(html).toMatch(/pointer-events:\s*auto/);
    });

    // S63.10 — the toast slot must not swallow clicks meant for the canvas.
    it('passThrough lets clicks through the child wrappers too', () => {
        const html = render(<PanelSlot anchor="BC" passThrough><span>x</span></PanelSlot>);
        expect(html).toMatch(/pointer-events:\s*none/);
        expect(html).not.toMatch(/pointer-events:\s*auto/);
    });

    it.each<[PanelAnchor, RegExp, RegExp]>([
        ['TL', /top:\s*16px/, /left:\s*16px/],
        ['TR', /top:\s*16px/, /right:\s*16px/],
        ['BL', /bottom:\s*16px/, /left:\s*16px/],
        ['BR', /bottom:\s*16px/, /right:\s*16px/],
    ])('corner %s places top/bottom + left/right offsets', (anchor, axis1, axis2) => {
        const html = render(<PanelSlot anchor={anchor}><span>x</span></PanelSlot>);
        expect(html).toMatch(axis1);
        expect(html).toMatch(axis2);
    });

    it.each<[PanelAnchor, RegExp, RegExp]>([
        ['TC', /top:\s*16px/, /translateX\(-50%\)/],
        ['BC', /bottom:\s*16px/, /translateX\(-50%\)/],
        ['ML', /left:\s*16px/, /translateY\(-50%\)/],
        ['MR', /right:\s*16px/, /translateY\(-50%\)/],
    ])('edge %s centers along the perpendicular axis', (anchor, axis, transform) => {
        const html = render(<PanelSlot anchor={anchor}><span>x</span></PanelSlot>);
        expect(html).toMatch(axis);
        expect(html).toMatch(transform);
    });

    it('honours the custom gap value', () => {
        const html = render(
            <PanelSlot anchor="TR" gap={24}>
                <span>a</span>
                <span>b</span>
            </PanelSlot>,
        );
        expect(html).toMatch(/gap:\s*24px/);
    });

    it('honours the custom edge value', () => {
        const html = render(<PanelSlot anchor="TL" edge={32}><span>x</span></PanelSlot>);
        expect(html).toMatch(/top:\s*32px/);
        expect(html).toMatch(/left:\s*32px/);
    });

    it('skips falsy children so {cond && <Panel/>} does not leave empty wrappers', () => {
        const html = render(
            <PanelSlot anchor="TR">
                <span data-id="real">real</span>
                {false}
                {null}
                {undefined}
            </PanelSlot>,
        );
        // Only one direct child wrapper rendered.
        const wrappers = html.match(/pointer-events:\s*auto/g) ?? [];
        expect(wrappers.length).toBe(1);
        expect(html).toContain('data-id="real"');
    });

    it('renders multiple children in document order', () => {
        const html = render(
            <PanelSlot anchor="TR">
                <span data-id="first">1</span>
                <span data-id="second">2</span>
                <span data-id="third">3</span>
            </PanelSlot>,
        );
        const firstIdx = html.indexOf('data-id="first"');
        const secondIdx = html.indexOf('data-id="second"');
        const thirdIdx = html.indexOf('data-id="third"');
        expect(firstIdx).toBeLessThan(secondIdx);
        expect(secondIdx).toBeLessThan(thirdIdx);
    });
});
