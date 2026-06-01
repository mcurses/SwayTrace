import { describe, expect, it } from '@jest/globals';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Sidebar } from '../Sidebar';

const TABS = [
    { id: 'a', label: 'Tab A', node: <span data-id="a-content">A</span> },
    { id: 'b', label: 'Tab B', node: <span data-id="b-content">B</span> },
    { id: 'c', label: 'Tab C', node: <span data-id="c-content">C</span> },
];

function render(side: 'left' | 'right', activeId: string, extra?: Partial<React.ComponentProps<typeof Sidebar>>): string {
    return renderToStaticMarkup(
        <Sidebar side={side} tabs={TABS} activeTabId={activeId} onTabChange={() => {}} {...extra} />,
    );
}

describe('Sidebar', () => {
    it('docks to the right edge by default', () => {
        const html = render('right', 'a');
        expect(html).toContain('data-sidebar="right"');
        expect(html).toMatch(/right:\s*0/);
    });

    it('docks to the left edge when side=left', () => {
        const html = render('left', 'a');
        expect(html).toContain('data-sidebar="left"');
        expect(html).toMatch(/left:\s*0/);
    });

    it('renders one tab button per tab', () => {
        const html = render('right', 'a');
        expect(html).toContain('>Tab A<');
        expect(html).toContain('>Tab B<');
        expect(html).toContain('>Tab C<');
    });

    it('shows ONLY the active tab content, not the others', () => {
        const html = render('right', 'b');
        expect(html).toContain('data-id="b-content"');
        expect(html).not.toContain('data-id="a-content"');
        expect(html).not.toContain('data-id="c-content"');
    });

    it('marks the active tab with aria-selected=true', () => {
        const html = render('right', 'b');
        const matches = html.match(/aria-selected="true"/g) ?? [];
        expect(matches.length).toBe(1);
    });

    it('falls back to the first tab when activeTabId is unknown', () => {
        const html = render('right', 'missing-id');
        expect(html).toContain('data-id="a-content"');
    });

    it('honors initialWidth', () => {
        const html = render('right', 'a', { initialWidth: 480 });
        expect(html).toMatch(/width:\s*480px/);
    });

    it('renders a drag handle', () => {
        const html = render('right', 'a');
        expect(html).toContain('data-sidebar-handle="true"');
    });

    it('clears topOffset when set (e.g. to clear an ActionBar)', () => {
        const html = render('right', 'a', { topOffset: 60 });
        expect(html).toMatch(/top:\s*60px/);
    });
});
