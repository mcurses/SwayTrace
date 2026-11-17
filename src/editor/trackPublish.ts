import type { TrackBundle } from './EditorState';
import type { DraftStorage } from './editorDraft';
import { drivableRefusal } from './trackIssuesGate';
import { markPublishAfterSignIn, readPublishedLink, rememberPublishedLink } from './publishedLinks';
import type { PublishResponse } from '../net/TrackSharingClient';

/**
 * S63.9 — Publish in the editor. One flow for the editor's Publish button
 * and the track manager's Publish (which opens the editor on the track):
 *
 * 1. A track that cannot be driven is refused with the reason (`drivableRefusal`).
 * 2. Not signed in: the dialog offers sign-in. Unsaved changes are saved
 *    first, the track is noted for after the redirect, and the editor reopens
 *    on it with this dialog; the creator presses Publish once more. Nothing is
 *    published by coming back from sign-in alone.
 * 3. Signed in: the dialog says what will happen (saved first if needed,
 *    updates the earlier upload, moderation) and waits for Publish.
 * 4. What is sent is the stored track. Publishing writes no track to storage
 *    except through that save.
 */

export type PublishDialogState =
    | { step: 'checking'; trackName: string }
    | { step: 'refused'; trackName: string; message: string }
    | { step: 'sign-in'; trackName: string; providers: string[]; saveFirst: boolean; note?: string }
    | { step: 'ready'; trackName: string; accountName: string; saveFirst: boolean; updatesExisting: boolean; fromServer: boolean }
    | { step: 'publishing'; trackName: string }
    | { step: 'done'; trackName: string; updated: boolean; link: string }
    | { step: 'failed'; trackName: string; message: string };

export interface PublishAccount {
    id: string;
    displayName: string;
}

export interface PublishDeps {
    whoAmI(): Promise<{ reachable: boolean; account: PublishAccount | null }>;
    providers(): Promise<string[]>;
    publish(bundle: TrackBundle, options: { previousSharedId?: string }): Promise<PublishResponse | null>;
    storage: DraftStorage;
    origin: string;
    loginUrl(provider: string): string;
    navigate(url: string): void;
    now(): number;
}

/** The part of the editor publishing needs (EditorManager implements it; tests fake it). */
export interface PublishEditor {
    workingBundle(): TrackBundle | null;
    /** Unsaved changes, or a track never stored. */
    needsSave(): boolean;
    /** Save; the stored track, or null when the save failed (the editor already said why). */
    save(): TrackBundle | null;
    storedBundle(id: string): TrackBundle | null;
}

export const PUBLISH_UNREACHABLE = "Can't reach the track server. Check your connection and try again.";
export const PUBLISH_SAVE_FAILED = 'The track could not be saved, so nothing was published.';
const SHARED_PREFIX = 'shared_';
const SERVER_ID = /^[a-z0-9]{8,32}$/;

/** The server id a track loaded from the server came from, if any. */
function serverIdOfLoaded(localId: string): string | undefined {
    if (!localId.startsWith(SHARED_PREFIX)) return undefined;
    const id = localId.slice(SHARED_PREFIX.length);
    return SERVER_ID.test(id) ? id : undefined;
}

/** Providers a creator can use (the dev-only fake provider needs a name and is left out, as in the account menu). */
function usableProviders(all: string[]): string[] {
    return all.filter((p) => p !== 'fake');
}

export function providerLabel(provider: string): string {
    if (provider === 'discord') return 'Discord';
    if (provider === 'github') return 'GitHub';
    return provider;
}

export class PublishController {
    private state: PublishDialogState | null = null;
    private account: PublishAccount | null = null;
    /** Bumped on open and close, so a late answer for a closed dialog is dropped. */
    private run = 0;

    constructor(
        private readonly editor: PublishEditor,
        private readonly deps: PublishDeps,
        private readonly onChange: (state: PublishDialogState | null) => void,
    ) {}

    current(): PublishDialogState | null {
        return this.state;
    }

    async open(): Promise<void> {
        const run = ++this.run;
        const working = this.editor.workingBundle();
        const trackName = working?.name || 'this track';
        if (!working) {
            this.set({ step: 'refused', trackName, message: 'There is no track to publish.' });
            return;
        }
        const refusal = drivableRefusal(working);
        if (refusal) {
            this.set({ step: 'refused', trackName, message: `Cannot publish yet: ${refusal}` });
            return;
        }
        this.set({ step: 'checking', trackName });
        const me = await this.deps.whoAmI();
        if (run !== this.run) return;
        if (!me.reachable) {
            this.set({ step: 'failed', trackName, message: PUBLISH_UNREACHABLE });
            return;
        }
        if (!me.account) {
            await this.offerSignIn(run, trackName);
            return;
        }
        this.account = me.account;
        const link = readPublishedLink(this.deps.storage, working.id);
        this.set({
            step: 'ready',
            trackName,
            accountName: me.account.displayName,
            saveFirst: this.editor.needsSave(),
            updatesExisting: !!link && link.accountId === me.account.id,
            fromServer: !link && serverIdOfLoaded(working.id) !== undefined,
        });
    }

    async confirmPublish(): Promise<void> {
        if (this.state?.step !== 'ready' || !this.account) return;
        const run = this.run;
        const account = this.account;
        const trackName = this.state.trackName;
        const bundle = this.storedForPublish();
        if (!bundle) {
            this.set({ step: 'failed', trackName, message: PUBLISH_SAVE_FAILED });
            return;
        }
        const link = readPublishedLink(this.deps.storage, bundle.id);
        const previousSharedId = link && link.accountId === account.id ? link.serverId : serverIdOfLoaded(bundle.id);
        this.set({ step: 'publishing', trackName: bundle.name || trackName });
        const result = await this.deps.publish(bundle, { previousSharedId });
        if (run !== this.run) return;
        const name = bundle.name || trackName;
        if (!result) {
            this.set({ step: 'failed', trackName: name, message: PUBLISH_UNREACHABLE });
            return;
        }
        if (!result.id) {
            if (result.httpStatus === 401) {
                await this.offerSignIn(run, name, 'Your sign-in has run out. Sign in again to publish.');
                return;
            }
            const hint = result.httpStatus === 403
                ? ' To publish your own version, change the track and save it (that makes your own copy), then publish that.'
                : '';
            this.set({ step: 'failed', trackName: name, message: `The server did not accept the track: ${result.reason ?? 'no reason given'}${hint}` });
            return;
        }
        rememberPublishedLink(this.deps.storage, bundle.id, { serverId: result.id, accountId: account.id, publishedAt: this.deps.now() });
        this.set({
            step: 'done',
            trackName: name,
            updated: previousSharedId === result.id,
            link: `${this.deps.origin}/?track=${encodeURIComponent(result.id)}`,
        });
    }

    /** Leave for sign-in. Unsaved changes are saved first; a failed save stays here. */
    signIn(provider: string): void {
        if (this.state?.step !== 'sign-in') return;
        const trackName = this.state.trackName;
        const bundle = this.storedForPublish();
        if (!bundle) {
            this.set({ step: 'failed', trackName, message: 'The track could not be saved, so sign-in was not started.' });
            return;
        }
        markPublishAfterSignIn(this.deps.storage, bundle.id, this.deps.now());
        this.deps.navigate(this.deps.loginUrl(provider));
    }

    close(): void {
        this.run++;
        this.set(null);
    }

    private storedForPublish(): TrackBundle | null {
        if (this.editor.needsSave()) return this.editor.save();
        const working = this.editor.workingBundle();
        return working ? this.editor.storedBundle(working.id) : null;
    }

    private async offerSignIn(run: number, trackName: string, note?: string): Promise<void> {
        const providers = usableProviders(await this.deps.providers());
        if (run !== this.run) return;
        this.set({ step: 'sign-in', trackName, providers, saveFirst: this.editor.needsSave(), ...(note ? { note } : {}) });
    }

    private set(state: PublishDialogState | null): void {
        this.state = state;
        this.onChange(state);
    }
}

/** The dialog's words for a state, one paragraph per entry. */
export function publishDialogText(state: PublishDialogState): string[] {
    const name = `"${state.trackName}"`;
    switch (state.step) {
        case 'checking':
            return ['Checking your sign-in…'];
        case 'publishing':
            return [`Publishing ${name}…`];
        case 'refused':
        case 'failed':
            return [state.message];
        case 'sign-in': {
            if (state.providers.length === 0) {
                return ['Sign-in is not set up on this server, so tracks cannot be published here.'];
            }
            const lines: string[] = [];
            if (state.note) lines.push(state.note);
            lines.push('Publishing needs an account, so moderators know who shared a track.');
            lines.push(`After signing in you come back to ${name} in the editor; press Publish once more to publish it.`);
            if (state.saveFirst) lines.push('Your unsaved changes are saved before you leave for sign-in.');
            return lines;
        }
        case 'ready': {
            const lines = [`Publish ${name} as ${state.accountName}?`];
            if (state.updatesExisting) lines.push('You published this track before. Publishing again updates that one; no second copy is made.');
            if (state.fromServer) lines.push('This track was loaded from the server. If you published it, this updates it; if another account did, the server refuses.');
            if (state.saveFirst) lines.push('Your unsaved changes are saved first.');
            lines.push('A moderator checks every published track before it shows in the community list. Until then, anyone with the direct link can drive it.');
            return lines;
        }
        case 'done':
            return state.updated
                ? [`Your published ${name} is updated. The new version waits for a moderator again and is hidden from the community list until it is approved.`,
                    'The direct link works now:']
                : [`${name} is published and waits for a moderator. It shows in the community list once a moderator approves it.`,
                    'The direct link works now:'];
    }
}

/** The confirm button's label in the ready step. */
export function publishConfirmLabel(state: PublishDialogState): string {
    return state.step === 'ready' && state.saveFirst ? 'Save and publish' : 'Publish';
}
