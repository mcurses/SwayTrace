import { describe, expect, it } from '@jest/globals';
import { copyInvite, hostMayShare, hostPublishQuestion, inviteUrl } from '../sessionMessages';

describe('copyInvite', () => {
    it('confirms when the clipboard took the link', async () => {
        const written: string[] = [];
        const r = await copyInvite({ writeText: async (t) => { written.push(t); } }, 'https://x/?room=abc');
        expect(written).toEqual(['https://x/?room=abc']);
        expect(r).toEqual({ copied: true, text: 'Invite link copied. Send it to a friend.', url: 'https://x/?room=abc' });
    });

    it('shows the link to copy by hand when there is no clipboard', async () => {
        const r = await copyInvite(undefined, 'https://x/?room=abc');
        expect(r.copied).toBe(false);
        expect(r.text).toMatch(/copy this link/i);
        expect(r.url).toBe('https://x/?room=abc');
    });

    it('shows the link to copy by hand when the clipboard refuses', async () => {
        const r = await copyInvite({ writeText: async () => { throw new Error('denied'); } }, 'https://x/?room=abc');
        expect(r.copied).toBe(false);
        expect(r.url).toBe('https://x/?room=abc');
    });

    it('builds the invite link from the page origin and room id', () => {
        expect(inviteUrl('https://play.example', 'a b')).toBe('https://play.example/?room=a%20b');
    });
});

describe('hostPublishQuestion — hosting never publishes a track without asking', () => {
    it('no question for built-in or already shared tracks', () => {
        expect(hostPublishQuestion(null, true)).toBeNull();
        expect(hostPublishQuestion(null, false)).toBeNull();
    });

    it('signed in: asks before sharing the custom track publicly', () => {
        const q = hostPublishQuestion({ name: 'My Loop' }, true);
        expect(q?.kind).toBe('ask');
        expect(q?.text).toContain('My Loop');
        expect(q?.text).toMatch(/public/i);
        expect(q?.confirmLabel).toBe('Share track and host');
    });

    it('signed out: says sharing needs sign-in, and that friends will not get the track', () => {
        const q = hostPublishQuestion({ name: 'My Loop' }, false);
        expect(q?.kind).toBe('needs-sign-in');
        expect(q?.text).toMatch(/sign in/i);
        expect(q?.text).toMatch(/friends/i);
        expect(q?.confirmLabel).toBe('Host without sharing');
    });
});

describe('hosting on a server without sign-in (E65.7)', () => {
    it('signed out and no provider offered: says sharing is not available here, offers only hosting without it', () => {
        const q = hostPublishQuestion({ name: 'My Loop' }, false, false);
        expect(q?.kind).toBe('sharing-unavailable');
        expect(q?.text).toContain('My Loop');
        expect(q?.text).toMatch(/sharing tracks is not available on this server/);
        expect(q?.text).toMatch(/friends/i);
        expect(q?.text).not.toMatch(/sign in/i);
        expect(q?.confirmLabel).toBe('Host without sharing');
    });

    it('with sign-in offered, the wording is unchanged', () => {
        expect(hostPublishQuestion({ name: 'My Loop' }, false, true)).toEqual(hostPublishQuestion({ name: 'My Loop' }, false));
        expect(hostPublishQuestion({ name: 'My Loop' }, true, false)?.kind).toBe('ask');
        expect(hostPublishQuestion(null, false, false)).toBeNull();
    });

    it('the track is shared only after the player agreed to share it', () => {
        expect(hostMayShare(null)).toBe(true);
        expect(hostMayShare(hostPublishQuestion({ name: 'a' }, true))).toBe(true);
        expect(hostMayShare(hostPublishQuestion({ name: 'a' }, false))).toBe(false);
        expect(hostMayShare(hostPublishQuestion({ name: 'a' }, false, false))).toBe(false);
    });
});
