import React, { useEffect, useState } from 'react';
import { Avatar, Button, Group, Stack, Text } from '@mantine/core';
import {
    AccountInfo, fetchMe, fetchProviders, loginUrl, logout,
} from '../../net/AuthClient';
import Pill from './Pill';
import type { PillTone } from '../theme';
import { listSharedTracks, SharedTrackListItem } from '../../net/TrackSharingClient';

/**
 * E56.4 — sign-in block for the player-controls popover. Accounts gate
 * UPLOADS only; this stays a small optional corner of the UI. Signed-in
 * authors also see their own uploads with moderation badges here.
 */
export default function AccountSection() {
    const [account, setAccount] = useState<AccountInfo | null>(null);
    const [providers, setProviders] = useState<string[]>([]);
    const [uploads, setUploads] = useState<SharedTrackListItem[]>([]);
    const [loaded, setLoaded] = useState(false);

    useEffect(() => {
        let cancelled = false;
        void (async () => {
            const [me, provs] = await Promise.all([fetchMe(), fetchProviders()]);
            if (cancelled) return;
            setAccount(me);
            setProviders(provs.filter((p) => p !== 'fake'));
            setLoaded(true);
            if (me) {
                const mine = await listSharedTracks({ mine: true });
                if (!cancelled) setUploads(mine);
            }
        })();
        return () => { cancelled = true; };
    }, []);

    if (!loaded) return null;

    if (!account) {
        if (providers.length === 0) return null; // no auth configured — hide entirely
        return (
            <Stack gap={4} data-testid="account-section">
                <Text size="xs" c="dimmed">Sign in to upload tracks:</Text>
                <Group gap={6}>
                    {providers.map((p) => (
                        <Button
                            key={p}
                            size="xs"
                            variant="default"
                            data-testid={`login-${p}`}
                            onClick={() => { window.location.assign(loginUrl(p)); }}
                        >
                            Sign in with {p === 'discord' ? 'Discord' : p === 'github' ? 'GitHub' : p}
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
                <Button
                    size="xs"
                    variant="subtle"
                    onClick={async () => { await logout(); setAccount(null); setUploads([]); }}
                >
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
