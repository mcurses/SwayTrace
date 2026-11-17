import React, { useEffect, useState } from 'react';
import { Avatar, Button, Group, Stack, Text } from '@mantine/core';
import {
    AccountInfo, fetchMe, fetchProvidersResult, loginUrl, logout,
} from '../../net/AuthClient';
import { providerLabel, signInProviders } from '../../net/signInProviders';
import Pill from './Pill';
import type { PillTone } from '../theme';
import { listSharedTracks, SharedTrackListItem } from '../../net/TrackSharingClient';

export interface AccountSectionBodyProps {
    account: AccountInfo | null;
    /** What `/auth/providers` lists (ordered and filtered here), or null when the server could not be asked. */
    providers: string[] | null;
    uploads: SharedTrackListItem[];
    onSignIn: (provider: string) => void;
    onSignOut: () => void;
}

/** E65.6 — what the sign-in block shows, without the fetching (render-testable). */
export function AccountSectionBody({ account, providers, uploads, onSignIn, onSignOut }: AccountSectionBodyProps): React.ReactElement | null {
    if (!account) {
        if (providers === null) return null; // server not reachable: say nothing
        const offered = signInProviders(providers);
        if (offered.length === 0) {
            // E65.7 — say plainly why there is no sign-in button.
            return <Text size="xs" c="dimmed" data-testid="account-section-none">Sign-in is not set up on this server</Text>;
        }
        return (
            <Stack gap={4} data-testid="account-section">
                <Text size="xs" c="dimmed">Sign in to upload tracks:</Text>
                <Group gap={6}>
                    {offered.map((p) => (
                        <Button
                            key={p}
                            size="xs"
                            variant="default"
                            data-testid={`login-${p}`}
                            onClick={() => onSignIn(p)}
                        >
                            {`Sign in with ${providerLabel(p)}`}
                        </Button>
                    ))}
                </Group>
            </Stack>
        );
    }

    const statusTone = (status?: string): PillTone =>
        status === 'approved' ? 'good' : status === 'rejected' ? 'danger' : 'warn';

    return (
        <Stack gap={4} data-testid="account-section">
            <Group gap={8}>
                <Avatar src={account.avatarUrl || undefined} size="sm" radius="xl" />
                <Text size="sm" fw={500} data-testid="account-name">{account.displayName}</Text>
                {account.admin && <Pill tone="community">mod</Pill>}
                <Button size="xs" variant="subtle" onClick={onSignOut}>
                    sign out
                </Button>
            </Group>
            {uploads.length > 0 && (
                <Stack gap={2} data-testid="my-uploads">
                    <Text size="xs" c="dimmed">My uploads:</Text>
                    {uploads.slice(0, 5).map((t) => (
                        <Group key={t.id} gap={6} wrap="nowrap">
                            <Pill tone={statusTone(t.status)}>{t.status ?? '?'}</Pill>
                            <Text size="xs" truncate>{t.name}</Text>
                            {t.status === 'rejected' && t.rejectReason && (
                                <Text size="xs" c="red" truncate>({t.rejectReason})</Text>
                            )}
                        </Group>
                    ))}
                </Stack>
            )}
        </Stack>
    );
}

/**
 * E56.4 — sign-in block for the player-controls popover. Accounts gate
 * UPLOADS only; this stays a small optional corner of the UI. Signed-in
 * authors also see their own uploads with moderation badges here.
 * `playerName` goes along with a sign-in so a provider that sends no name
 * (Apple) can use it for a new account (E65.4).
 */
export default function AccountSection({ playerName }: { playerName?: string } = {}) {
    const [account, setAccount] = useState<AccountInfo | null>(null);
    const [providers, setProviders] = useState<string[] | null>(null);
    const [uploads, setUploads] = useState<SharedTrackListItem[]>([]);
    const [loaded, setLoaded] = useState(false);

    useEffect(() => {
        let cancelled = false;
        void (async () => {
            const [me, provs] = await Promise.all([fetchMe(), fetchProvidersResult()]);
            if (cancelled) return;
            setAccount(me);
            setProviders(provs);
            setLoaded(true);
            if (me) {
                const mine = await listSharedTracks({ mine: true });
                if (!cancelled) setUploads(mine);
            }
        })();
        return () => { cancelled = true; };
    }, []);

    if (!loaded) return null;
    return (
        <AccountSectionBody
            account={account}
            providers={providers}
            uploads={uploads}
            onSignIn={(p) => { window.location.assign(loginUrl(p, playerName)); }}
            onSignOut={async () => { await logout(); setAccount(null); setUploads([]); }}
        />
    );
}
