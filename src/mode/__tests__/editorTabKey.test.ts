import { describe, expect, it } from '@jest/globals';
import { editorOwnsTab, TabKeyContext } from '../editorTabKey';

const ctx = (over: Partial<TabKeyContext> = {}): TabKeyContext => ({
    shiftKey: false, ctrlKey: false, altKey: false, metaKey: false,
    activeTag: 'BODY', dialogOpen: false, ...over,
});

describe('editorOwnsTab', () => {
    it('takes a plain Tab when focus is on the page or the canvas', () => {
        expect(editorOwnsTab(ctx())).toBe(true);
        expect(editorOwnsTab(ctx({ activeTag: 'CANVAS' }))).toBe(true);
        expect(editorOwnsTab(ctx({ activeTag: null }))).toBe(true);
    });

    it.each(['BUTTON', 'A', 'INPUT', 'SELECT', 'DIV'])('leaves Tab to the browser when a %s has focus', (tag) => {
        expect(editorOwnsTab(ctx({ activeTag: tag }))).toBe(false);
    });

    it('leaves Tab to the browser while a dialog is open', () => {
        expect(editorOwnsTab(ctx({ dialogOpen: true }))).toBe(false);
    });

    it('leaves Shift+Tab and other modified Tabs alone', () => {
        expect(editorOwnsTab(ctx({ shiftKey: true }))).toBe(false);
        expect(editorOwnsTab(ctx({ ctrlKey: true }))).toBe(false);
        expect(editorOwnsTab(ctx({ altKey: true }))).toBe(false);
        expect(editorOwnsTab(ctx({ metaKey: true }))).toBe(false);
    });
});
