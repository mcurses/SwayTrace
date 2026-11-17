/**
 * E61.5 — the words the session panel says: the invite link, and the
 * question before hosting shares a custom track.
 */

export interface InviteResult {
    copied: boolean;
    text: string;
    url: string;
}

export function inviteUrl(origin: string, roomId: string): string {
    return `${origin}/?room=${encodeURIComponent(roomId)}`;
}

/** Copy the invite; on any failure hand the link back to be copied by hand. */
export async function copyInvite(
    clipboard: { writeText(text: string): Promise<void> } | undefined | null,
    url: string,
): Promise<InviteResult> {
    try {
        if (!clipboard) throw new Error('no clipboard');
        await clipboard.writeText(url);
        return { copied: true, text: 'Invite link copied. Send it to a friend.', url };
    } catch {
        return { copied: false, text: "Couldn't copy automatically. Copy this link:", url };
    }
}

export interface PublishQuestion {
    kind: 'ask' | 'needs-sign-in';
    text: string;
    confirmLabel: string;
}

/**
 * Hosting on a track that only exists in this browser: friends can only
 * load it once it is shared on the server, which is public and needs an
 * account. `localTrack` is null for built-in and already shared tracks.
 */
export function hostPublishQuestion(
    localTrack: { name: string } | null,
    signedIn: boolean,
): PublishQuestion | null {
    if (!localTrack) return null;
    if (signedIn) {
        return {
            kind: 'ask',
            text: `Your track "${localTrack.name}" only exists in this browser. To let friends load it, `
                + 'it gets shared on the server, where it is public (after moderation, anyone can find it in the track browser).',
            confirmLabel: 'Share track and host',
        };
    }
    return {
        kind: 'needs-sign-in',
        text: `Your track "${localTrack.name}" only exists in this browser, and sharing a track needs an account. `
            + 'Sign in on the Garage tab first, or host without sharing: friends who join will not be able to load this track.',
        confirmLabel: 'Host without sharing',
    };
}
