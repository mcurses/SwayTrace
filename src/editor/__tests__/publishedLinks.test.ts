/**
 * S63.9 — which server track a local track was published as, and the
 * "reopen this track to publish" note that survives the sign-in redirect.
 */
import { describe, expect, it } from '@jest/globals';
import {
    PENDING_PUBLISH_KEY,
    PENDING_PUBLISH_MAX_AGE_MS,
    PUBLISHED_KEY,
    markPublishAfterSignIn,
    readPublishedLink,
    rememberPublishedLink,
    takePublishAfterSignIn,
    trackToPublishOnBoot,
} from '../publishedLinks';
import type { DraftStorage } from '../editorDraft';

function memoryStorage(): DraftStorage & { data: Map<string, string> } {
    const data = new Map<string, string>();
    return {
        data,
        getItem: (k) => data.get(k) ?? null,
        setItem: (k, v) => { data.set(k, v); },
        removeItem: (k) => { data.delete(k); },
    };
}

const broken: DraftStorage = {
    getItem: () => { throw new Error('blocked'); },
    setItem: () => { throw new Error('blocked'); },
    removeItem: () => { throw new Error('blocked'); },
};

describe('published links (S63.9)', () => {
    it('remembers the server id and account per local track', () => {
        const s = memoryStorage();
        expect(readPublishedLink(s, 'custom_a')).toBeNull();
        expect(rememberPublishedLink(s, 'custom_a', { serverId: 'abc12345', accountId: 'acc1', publishedAt: 5 })).toBe(true);
        rememberPublishedLink(s, 'custom_b', { serverId: 'zzz99999', accountId: 'acc1', publishedAt: 6 });
        expect(readPublishedLink(s, 'custom_a')).toEqual({ serverId: 'abc12345', accountId: 'acc1', publishedAt: 5 });
        expect(readPublishedLink(s, 'custom_b')?.serverId).toBe('zzz99999');
    });

    it('lives outside track storage (key does not start with customTracks)', () => {
        expect(PUBLISHED_KEY.startsWith('customTracks')).toBe(false);
        expect(PENDING_PUBLISH_KEY.startsWith('customTracks')).toBe(false);
    });

    it('ignores unreadable data and blocked storage', () => {
        const s = memoryStorage();
        s.data.set(PUBLISHED_KEY, '{nope');
        expect(readPublishedLink(s, 'custom_a')).toBeNull();
        s.data.set(PUBLISHED_KEY, JSON.stringify({ custom_a: { serverId: 42 } }));
        expect(readPublishedLink(s, 'custom_a')).toBeNull();
        expect(readPublishedLink(broken, 'custom_a')).toBeNull();
        expect(rememberPublishedLink(broken, 'custom_a', { serverId: 'x', accountId: 'y', publishedAt: 1 })).toBe(false);
    });

    it('the publish-after-sign-in note is read once and expires', () => {
        const s = memoryStorage();
        expect(markPublishAfterSignIn(s, 'custom_a', 1000)).toBe(true);
        expect(takePublishAfterSignIn(s, 2000)).toBe('custom_a');
        expect(takePublishAfterSignIn(s, 2000)).toBeNull();

        markPublishAfterSignIn(s, 'custom_a', 1000);
        expect(takePublishAfterSignIn(s, 1000 + PENDING_PUBLISH_MAX_AGE_MS + 1)).toBeNull();
        expect(s.data.has(PENDING_PUBLISH_KEY)).toBe(false);
        expect(takePublishAfterSignIn(broken, 0)).toBeNull();
    });
});

describe('coming back from sign-in (S63.9)', () => {
    it('reopens the noted track only when the page came back from a sign-in', () => {
        const s = memoryStorage();
        markPublishAfterSignIn(s, 'custom_a', 1000);
        expect(trackToPublishOnBoot(s, { token: 'tok', error: null }, 2000)).toBe('custom_a');
    });

    it('a failed sign-in also reopens it, so the creator can try again', () => {
        const s = memoryStorage();
        markPublishAfterSignIn(s, 'custom_a', 1000);
        expect(trackToPublishOnBoot(s, { token: null, error: 'denied' }, 2000)).toBe('custom_a');
    });

    it('a plain page load drops the note, so a later unrelated sign-in does not open the editor', () => {
        const s = memoryStorage();
        markPublishAfterSignIn(s, 'custom_a', 1000);
        expect(trackToPublishOnBoot(s, { token: null, error: null }, 2000)).toBeNull();
        expect(s.data.has(PENDING_PUBLISH_KEY)).toBe(false);
    });
});
