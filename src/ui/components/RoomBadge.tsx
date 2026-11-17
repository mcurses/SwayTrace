import React, { useEffect, useState } from 'react';
import { ActionIcon, Button, Group, Text } from '@mantine/core';
import Pill from './Pill';
import { IconMenu2 } from '@tabler/icons-react';
import { RoomController } from '../../net/RoomController';
import type { RoomSummary } from '../../net/SessionClient';
import { GameEventBus } from '../../runtime/events/GameEvents';
import { isTouchDevice } from '../../runtime/MobileEnv';

/**
 * E57.1 — the always-on corner affordance: session status + the way
 * into the menu. Replaces the old standalone SessionPanel popover and
 * the mobile hamburger drawer toggle.
 */
export default function RoomBadge({ controller, events }: {
    controller: RoomController | null;
    events: GameEventBus | undefined;
}) {
    const [room, setRoom] = useState<RoomSummary | null>(controller?.room ?? null);
    const mobile = isTouchDevice();

    useEffect(() => {
        if (!controller) return;
        const iv = window.setInterval(() => setRoom(controller.room), 1000);
        return () => window.clearInterval(iv);
    }, [controller]);

    const open = (tab: string) => events?.emit('ui:openMenu' as any, { tab } as any);

    const label = room ? room.name : 'free drive';
    const detail = room
        ? `${room.participantCount}/${room.settings?.maxPlayers ?? '–'} players`
        : 'Esc';

    if (mobile) {
        return (
            <ActionIcon
                variant="default"
                size="xl"
                aria-label="Open menu"
                data-testid="menu-button"
                onClick={() => open('play')}
                style={{ pointerEvents: 'auto' }}
            >
                <IconMenu2 size={22} />
            </ActionIcon>
        );
    }

    return (
        <Button
            variant="default"
            size="xs"
            data-testid="room-badge"
            onClick={() => open('play')}
            style={{ pointerEvents: 'auto' }}
        >
            <Group gap={6}>
                <IconMenu2 size={14} />
                <Text size="xs" fw={600}>Menu</Text>
                <Pill tone={room ? 'good' : 'neutral'}>{label}</Pill>
                <Text size="xs" c="dimmed">{detail}</Text>
            </Group>
        </Button>
    );
}
