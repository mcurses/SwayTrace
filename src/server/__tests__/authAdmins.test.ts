/**
 * E65.5 — the moderator list names provider and id, so a Discord id no
 * longer makes a same-id account of another provider a moderator.
 */
import { describe, expect, it } from '@jest/globals';
import type { AccountRow } from '../accountStore';
import { adminMatcher } from '../authRoutes';

function acct(provider: string, providerUserId: string): AccountRow {
    return { id: 'x', provider, providerUserId, displayName: 'n', avatarUrl: '', createdAt: 0, bannedAt: null };
}

describe('moderator list (E65.5)', () => {
    it('a bare id in ADMIN_DISCORD_IDS still means that Discord id (and the dev fake name)', () => {
        const isAdmin = adminMatcher({ ADMIN_DISCORD_IDS: '111222333444555666, modmax' });
        expect(isAdmin(acct('discord', '111222333444555666'))).toBe(true);
        expect(isAdmin(acct('fake', 'modmax'))).toBe(true);
    });

    it('a Discord id no longer makes a GitHub, Google or Apple account with the same id a moderator', () => {
        const isAdmin = adminMatcher({ ADMIN_DISCORD_IDS: '12345' });
        for (const p of ['github', 'google', 'apple']) expect(isAdmin(acct(p, '12345'))).toBe(false);
    });

    it('SWAYTRACE_ADMINS takes provider:id entries for every provider, alongside ADMIN_DISCORD_IDS', () => {
        const isAdmin = adminMatcher({
            ADMIN_DISCORD_IDS: '111',
            SWAYTRACE_ADMINS: 'github:583231, google:109876543210987654321,apple:001234.abcdef.0042 , discord:222',
        });
        expect(isAdmin(acct('discord', '111'))).toBe(true);
        expect(isAdmin(acct('discord', '222'))).toBe(true);
        expect(isAdmin(acct('github', '583231'))).toBe(true);
        expect(isAdmin(acct('google', '109876543210987654321'))).toBe(true);
        expect(isAdmin(acct('apple', '001234.abcdef.0042'))).toBe(true);
        expect(isAdmin(acct('discord', '583231'))).toBe(false);
        expect(isAdmin(acct('apple', '109876543210987654321'))).toBe(false);
    });

    it('provider:id works in ADMIN_DISCORD_IDS too; bare ids work in SWAYTRACE_ADMINS as Discord ids', () => {
        const isAdmin = adminMatcher({ ADMIN_DISCORD_IDS: 'google:42', SWAYTRACE_ADMINS: '77' });
        expect(isAdmin(acct('google', '42'))).toBe(true);
        expect(isAdmin(acct('discord', '77'))).toBe(true);
        expect(isAdmin(acct('github', '77'))).toBe(false);
    });

    it('empty or unset lists make nobody a moderator', () => {
        const isAdmin = adminMatcher({ SWAYTRACE_ADMINS: ' , ' });
        expect(isAdmin(acct('discord', ''))).toBe(false);
        expect(isAdmin(acct('google', ''))).toBe(false);
        expect(adminMatcher({})(acct('discord', '1'))).toBe(false);
    });
});
