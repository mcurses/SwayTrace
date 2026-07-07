import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';
import { AccountStore } from '../accountStore';

describe('AccountStore (E56)', () => {
    let store: AccountStore;

    beforeEach(() => { store = new AccountStore(':memory:'); });
    afterEach(() => { store.close(); });

    it('upsert creates once per (provider, providerUserId) and refreshes profile', () => {
        const a = store.upsertOAuthAccount('discord', '42', 'Maxi', 'http://a/1.png', 1000);
        const b = store.upsertOAuthAccount('discord', '42', 'MaxiNew', 'http://a/2.png', 2000);
        expect(b.id).toBe(a.id);
        expect(b.displayName).toBe('MaxiNew');
        expect(b.createdAt).toBe(1000);
        // Same user id on a DIFFERENT provider is a separate account.
        const c = store.upsertOAuthAccount('github', '42', 'Maxi', '', 3000);
        expect(c.id).not.toBe(a.id);
    });

    it('ban persists through login upserts', () => {
        const a = store.upsertOAuthAccount('discord', '42', 'Maxi', '', 1000);
        expect(store.ban(a.id, 2000)).toBe(true);
        const again = store.upsertOAuthAccount('discord', '42', 'Maxi', '', 3000);
        expect(again.bannedAt).toBe(2000);
    });

    it('upload quota counts within a rolling window', () => {
        const a = store.upsertOAuthAccount('discord', '42', 'Maxi', '', 1000);
        store.recordUpload(a.id, 't1', 10_000);
        store.recordUpload(a.id, 't2', 20_000);
        store.recordUpload(a.id, 't3', 100_000);
        expect(store.countUploadsSince(a.id, 15_000)).toBe(2);
        expect(store.countUploadsSince(a.id, 0)).toBe(3);
        expect(store.oldestUploadSince(a.id, 15_000)).toBe(20_000);
    });

    it('reports are distinct per account and counted per track', () => {
        expect(store.addReport('trk', 'acc1', 1000)).toBe(1);
        expect(store.addReport('trk', 'acc1', 2000)).toBe(1); // same reporter — idempotent
        expect(store.addReport('trk', 'acc2', 3000)).toBe(2);
        expect(store.addReport('trk', 'acc3', 4000)).toBe(3);
        expect(store.reportCount('other')).toBe(0);
    });
});
