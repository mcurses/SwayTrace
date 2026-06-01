import { describe, expect, it } from '@jest/globals';
import { eventTargetIsTextInput } from '../Dom';

function fakeEvent(target: any): Event {
    return { target } as unknown as Event;
}

describe('eventTargetIsTextInput', () => {
    it('returns false when target is missing', () => {
        expect(eventTargetIsTextInput(fakeEvent(null))).toBe(false);
    });

    it('returns true for a plain INPUT (defaulting to text)', () => {
        expect(eventTargetIsTextInput(fakeEvent({ tagName: 'INPUT' }))).toBe(true);
    });

    it('returns true for INPUT type=text', () => {
        expect(eventTargetIsTextInput(fakeEvent({ tagName: 'INPUT', type: 'text' }))).toBe(true);
    });

    it('returns true for INPUT type=search/email/url/password/number', () => {
        for (const type of ['search', 'email', 'url', 'password', 'number', 'tel']) {
            expect(eventTargetIsTextInput(fakeEvent({ tagName: 'INPUT', type }))).toBe(true);
        }
    });

    it('returns false for INPUT type=button/checkbox/submit/file/range/color/radio', () => {
        for (const type of ['button', 'checkbox', 'submit', 'file', 'range', 'color', 'radio']) {
            expect(eventTargetIsTextInput(fakeEvent({ tagName: 'INPUT', type }))).toBe(false);
        }
    });

    it('returns true for TEXTAREA', () => {
        expect(eventTargetIsTextInput(fakeEvent({ tagName: 'TEXTAREA' }))).toBe(true);
    });

    it('returns true for a contentEditable div', () => {
        expect(eventTargetIsTextInput(fakeEvent({ tagName: 'DIV', isContentEditable: true }))).toBe(true);
    });

    it('returns false for a regular div / canvas / body', () => {
        expect(eventTargetIsTextInput(fakeEvent({ tagName: 'DIV' }))).toBe(false);
        expect(eventTargetIsTextInput(fakeEvent({ tagName: 'CANVAS' }))).toBe(false);
        expect(eventTargetIsTextInput(fakeEvent({ tagName: 'BODY' }))).toBe(false);
    });
});
