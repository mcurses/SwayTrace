/**
 * S63.9 — Publish in the editor: refusals, sign-in with a way back, saving
 * first, updating the earlier upload, and the words the creator reads.
 */
import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { PublishController, PublishDeps, PublishDialogState, PublishEditor, publishDialogText } from '../trackPublish';
import { readPublishedLink, rememberPublishedLink, takePublishAfterSignIn } from '../publishedLinks';
import type { DraftStorage } from '../editorDraft';
import { Serializer } from '../Serializer';
import type { TrackBundle } from '../EditorState';

function roadBundle(id = 'custom_a', name = 'Loop'): TrackBundle {
    const b = { ...Serializer.createEmptyBundle(), id, name };
    b.centerPath = [{ id: 'n1', x: 0, y: 0 }, { id: 'n2', x: 100, y: 0 }, { id: 'n3', x: 50, y: 80 }] as TrackBundle['centerPath'];
    return b;
}

function memoryStorage(): DraftStorage {
    const data = new Map<string, string>();
    return { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => { data.set(k, v); }, removeItem: (k) => { data.delete(k); } };
}

class FakeEditor implements PublishEditor {
    bundle: TrackBundle | null = roadBundle();
    dirty = false;
    saveWorks = true;
    saves = 0;
    /** What a save turns the id into (a community copy forks to a new id). */
    savedId: string | null = null;
    workingBundle(): TrackBundle | null { return this.bundle; }
    needsSave(): boolean { return this.dirty; }
    save(): TrackBundle | null {
        this.saves++;
        if (!this.saveWorks || !this.bundle) return null;
        if (this.savedId) this.bundle = { ...this.bundle, id: this.savedId };
        this.dirty = false;
        return this.bundle;
    }
    storedBundle(id: string): TrackBundle | null { return this.bundle && this.bundle.id === id ? this.bundle : null; }
}

describe('publishing from the editor (S63.9)', () => {
    let editor: FakeEditor;
    let storage: DraftStorage;
    let states: (PublishDialogState | null)[];
    let me: { reachable: boolean; account: { id: string; displayName: string } | null };
    let publish: jest.Mock<PublishDeps['publish']>;
    let navigate: jest.Mock<(url: string) => void>;
    let controller: PublishController;
    const last = () => states[states.length - 1];

    beforeEach(() => {
        editor = new FakeEditor();
        storage = memoryStorage();
        states = [];
        me = { reachable: true, account: { id: 'acc1', displayName: 'Ana' } };
        publish = jest.fn<PublishDeps['publish']>(async () => ({ id: 'srv11111', url: '/?track=srv11111', status: 'pending' }));
        navigate = jest.fn<(url: string) => void>();
        controller = new PublishController(editor, {
            whoAmI: async () => me,
            providers: async () => ['discord', 'fake'],
            publish,
            storage,
            origin: 'https://game.example',
            loginUrl: (p) => `https://game.example/auth/${p}?return=x`,
            navigate,
            now: () => 1000,
        }, (s) => states.push(s));
    });

    describe('AC1 — available in the editor, sign-in with a way back', () => {
        it('a track that cannot be driven is refused with the reason, and nothing is sent', async () => {
            editor.bundle = { ...Serializer.createEmptyBundle(), id: 'custom_a', name: 'Empty' };
            await controller.open();
            expect(last()).toMatchObject({ step: 'refused' });
            expect((last() as { message: string }).message).toMatch(/^Cannot publish yet: /);
            expect(publish).not.toHaveBeenCalled();
        });

        it('not signed in: offers the real providers (not the dev fake) and says how the way back works', async () => {
            me = { reachable: true, account: null };
            await controller.open();
            expect(last()).toMatchObject({ step: 'sign-in', providers: ['discord'], saveFirst: false });
            expect(publishDialogText(last()!).join(' ')).toContain('press Publish once more');
        });

        it('not signed in: lists every real provider the server offers in the shared order (E65.6)', async () => {
            me = { reachable: true, account: null };
            controller = new PublishController(editor, {
                whoAmI: async () => me, providers: async () => ['apple', 'fake', 'google', 'discord', 'github'], publish, storage,
                origin: 'https://game.example', loginUrl: (p) => `https://game.example/auth/${p}?return=x`, navigate, now: () => 1000,
            }, (s) => states.push(s));
            await controller.open();
            expect(last()).toMatchObject({ step: 'sign-in', providers: ['discord', 'github', 'google', 'apple'] });
        });

        it('sign-in saves unsaved changes first, notes the track, and leaves for the provider; nothing is published', async () => {
            me = { reachable: true, account: null };
            editor.dirty = true;
            await controller.open();
            expect(last()).toMatchObject({ step: 'sign-in', saveFirst: true });
            expect(publishDialogText(last()!).join(' ')).toContain('saved before you leave');
            controller.signIn('discord');
            expect(editor.saves).toBe(1);
            expect(takePublishAfterSignIn(storage, 2000)).toBe('custom_a');
            expect(navigate).toHaveBeenCalledWith('https://game.example/auth/discord?return=x');
            expect(publish).not.toHaveBeenCalled();
        });

        it('a failed save before sign-in stays in the editor', async () => {
            me = { reachable: true, account: null };
            editor.dirty = true;
            editor.saveWorks = false;
            await controller.open();
            controller.signIn('discord');
            expect(navigate).not.toHaveBeenCalled();
            expect(last()).toMatchObject({ step: 'failed' });
            expect(takePublishAfterSignIn(storage, 2000)).toBeNull();
        });

        it('signed in: asks before publishing; nothing is sent until Publish is pressed', async () => {
            await controller.open();
            expect(last()).toMatchObject({ step: 'ready', accountName: 'Ana', updatesExisting: false });
            expect(publish).not.toHaveBeenCalled();
        });

        it('an unreachable server is said as such, not as "sign in"', async () => {
            me = { reachable: false, account: null };
            await controller.open();
            expect(last()).toMatchObject({ step: 'failed' });
            expect((last() as { message: string }).message).toMatch(/Can't reach the track server/);
        });
    });

    describe('AC2 — moderation wording and one published track per local track', () => {
        it('publishes the stored track and says it waits for a moderator, with the direct link', async () => {
            await controller.open();
            await controller.confirmPublish();
            expect(publish).toHaveBeenCalledTimes(1);
            expect(publish.mock.calls[0][1]).toEqual({ previousSharedId: undefined });
            const done = last();
            expect(done).toMatchObject({ step: 'done', link: 'https://game.example/?track=srv11111' });
            const text = publishDialogText(done!).join(' ');
            expect(text).toContain('waits for a moderator');
            expect(text).toContain('community list');
            expect(text).toContain('direct link works now');
            expect(readPublishedLink(storage, 'custom_a')).toEqual({ serverId: 'srv11111', accountId: 'acc1', publishedAt: 1000 });
        });

        it('publishing the same track again sends the earlier id and says the published one is updated', async () => {
            rememberPublishedLink(storage, 'custom_a', { serverId: 'srv11111', accountId: 'acc1', publishedAt: 1 });
            await controller.open();
            expect(last()).toMatchObject({ step: 'ready', updatesExisting: true });
            expect(publishDialogText(last()!).join(' ')).toContain('no second copy');
            await controller.confirmPublish();
            expect(publish.mock.calls[0][1]).toEqual({ previousSharedId: 'srv11111' });
            expect(publishDialogText(last()!).join(' ')).toMatch(/updated.*waits for a moderator again/);
        });

        it('a link made by another account is not reused (that would be refused by the server)', async () => {
            rememberPublishedLink(storage, 'custom_a', { serverId: 'srv11111', accountId: 'someone-else', publishedAt: 1 });
            await controller.open();
            expect(last()).toMatchObject({ step: 'ready', updatesExisting: false });
            await controller.confirmPublish();
            expect(publish.mock.calls[0][1]).toEqual({ previousSharedId: undefined });
        });

        it('unsaved changes are saved first, and the dialog says so', async () => {
            editor.dirty = true;
            await controller.open();
            expect(last()).toMatchObject({ step: 'ready', saveFirst: true });
            expect(publishDialogText(last()!).join(' ')).toContain('saved first');
            await controller.confirmPublish();
            expect(editor.saves).toBe(1);
            expect(publish).toHaveBeenCalledTimes(1);
        });

        it('a failed save publishes nothing', async () => {
            editor.dirty = true;
            editor.saveWorks = false;
            await controller.open();
            await controller.confirmPublish();
            expect(publish).not.toHaveBeenCalled();
            expect(last()).toMatchObject({ step: 'failed' });
        });

        it("the server's reason is shown as it is", async () => {
            publish.mockResolvedValueOnce({ id: '', url: '', reason: 'upload limit reached (2/day) — try again in ~5h', httpStatus: 429 });
            await controller.open();
            await controller.confirmPublish();
            expect((last() as { message: string }).message).toBe('The server did not accept the track: upload limit reached (2/day) — try again in ~5h');
        });

        it('an expired sign-in (401) leads back to sign-in', async () => {
            publish.mockResolvedValueOnce({ id: '', url: '', reason: 'sign in', httpStatus: 401 });
            await controller.open();
            await controller.confirmPublish();
            expect(last()).toMatchObject({ step: 'sign-in', providers: ['discord'] });
        });

        it('a track loaded from the server tries to update that upload; the server decides whose it is', async () => {
            editor.bundle = roadBundle('shared_srv22222');
            await controller.open();
            expect(last()).toMatchObject({ step: 'ready', fromServer: true });
            publish.mockResolvedValueOnce({ id: '', url: '', reason: 'that track belongs to another account', httpStatus: 403 });
            await controller.confirmPublish();
            expect(publish.mock.calls[0][1]).toEqual({ previousSharedId: 'srv22222' });
            expect((last() as { message: string }).message).toMatch(/belongs to another account.*own copy/);
        });

        it('closing while the check runs drops the late answer', async () => {
            const pending = controller.open();
            controller.close();
            await pending;
            expect(last()).toBeNull();
        });
    });
});
