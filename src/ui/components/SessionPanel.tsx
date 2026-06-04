import React, { useEffect, useState } from 'react';
import { Popover, Button, Stack, Group, Text, TextInput, Badge, Loader, Divider, ScrollArea } from '@mantine/core';
import { RoomController } from '../../net/RoomController';
import { RoomSummary, SessionClient } from '../../net/SessionClient';
import { isTouchDevice } from '../../runtime/MobileEnv';

interface Props {
    /** Game exposes this on `window.__SWAYTRACE_AGENT__.game.roomController` */
    controller: RoomController | null;
    client: SessionClient | null;
    visible?: boolean;
    /** Current track name to seed `host()` with; defaults to whatever the host has loaded. */
    currentTrackName?: string;
    /**
     * P094 — host flow calls this BEFORE createRoom. Local-only
     * `custom_*` tracks get published and the host's session is
     * swapped to the resulting `shared_*` id so joiners can fetch.
     * Returns the trackId to use for the room.
     */
    publishCurrentTrackIfLocal?: () => Promise<string>;
}

export default function SessionPanel({ controller, client, visible = true, currentTrackName, publishCurrentTrackIfLocal }: Props) {
    const [room, setRoom] = useState<RoomSummary | null>(controller?.room ?? null);
    const [opened, setOpened] = useState(false);
    const [rooms, setRooms] = useState<RoomSummary[]>([]);
    const [loadingList, setLoadingList] = useState(false);
    const [hostName, setHostName] = useState('');
    const [joinId, setJoinId] = useState('');
    const [busy, setBusy] = useState(false);

    // Re-render when the controller fires onUpdated. We poll the
    // controller's snapshot getter (cheap; just a property read) to
    // pick up changes the event bus may not have reached yet.
    useEffect(() => {
        if (!controller) return;
        const tick = () => setRoom(controller.room);
        const iv = window.setInterval(tick, 1000);
        return () => window.clearInterval(iv);
    }, [controller]);

    async function refreshRooms() {
        if (!client) return;
        setLoadingList(true);
        try {
            const list = await client.listPublicRooms();
            setRooms(list);
        } finally {
            setLoadingList(false);
        }
    }

    async function handleHost() {
        if (!controller || !hostName.trim()) return;
        setBusy(true);
        try {
            // P094 — publish a local-only `custom_*` first so joiners
            // can auto-download via fetchSharedTrack. Returns the
            // trackId the room should use (swapped to `shared_*` for
            // custom tracks, untouched for built-ins / already-shared).
            let trackToUse = currentTrackName ?? '';
            if (publishCurrentTrackIfLocal) {
                try { trackToUse = await publishCurrentTrackIfLocal(); } catch { /* fall back to currentTrackName */ }
            }
            await controller.host(hostName.trim(), trackToUse || undefined);
            setRoom(controller.room);
            setOpened(false);
            setHostName('');
        } finally {
            setBusy(false);
        }
    }

    async function handleJoin(id: string) {
        if (!controller) return;
        setBusy(true);
        try {
            await controller.join(id);
            setRoom(controller.room);
            setOpened(false);
            setJoinId('');
        } finally {
            setBusy(false);
        }
    }

    async function handleLeave() {
        if (!controller) return;
        setBusy(true);
        try {
            await controller.leave();
            setRoom(null);
            setOpened(false);
        } finally {
            setBusy(false);
        }
    }

    if (!visible) return null;

    // E42.5 — Mantine sizes bumped on touch devices so every tap
    // target clears the 44 px guideline. Popover dropdown widens
    // to fit the drawer (mobile menu) it lives inside.
    const mobile = isTouchDevice();
    const sz = mobile ? 'md' : 'xs';
    const popoverWidth = mobile ? 'target' : 320;
    const scrollH = mobile ? 240 : 160;

    const label = room
        ? (controller?.isHost ? `hosting "${room.name}"` : `in "${room.name}"`)
        : 'temp';
    const detail = room
        ? `${room.participantCount} player${room.participantCount === 1 ? '' : 's'}`
        : 'only you';

    return (
        <div data-testid="session-panel" style={mobile ? { width: '100%' } : undefined}>
            <Popover opened={opened} onChange={setOpened} position="bottom-start" withinPortal width={popoverWidth}>
                <Popover.Target>
                    <Button
                        variant="default"
                        size={sz}
                        fullWidth={mobile}
                        onClick={() => {
                            setOpened((o) => !o);
                            if (!opened) void refreshRooms();
                        }}
                    >
                        <Group gap={6}>
                            <Text size={sz} fw={500}>Session:</Text>
                            <Badge size={sz} color={room ? 'green' : 'gray'}>{label}</Badge>
                            <Text size={sz} c="dimmed">· {detail}</Text>
                        </Group>
                    </Button>
                </Popover.Target>
                <Popover.Dropdown w={popoverWidth as any}>
                    <Stack gap="sm">
                        {room ? (
                            <>
                                <Text size="sm" fw={500}>
                                    {controller?.isHost ? 'You are hosting' : `Joined ${room.name}`}
                                </Text>
                                <Text size="xs" c="dimmed">
                                    Host: {room.hostName || 'anon'} · {room.participantCount} players · id {room.id}
                                </Text>
                                <Button color="red" variant="default" size={sz} onClick={handleLeave} loading={busy}>
                                    Leave room
                                </Button>
                            </>
                        ) : (
                            <>
                                <Text size="sm" fw={500}>Host new room</Text>
                                <Group gap={6}>
                                    <TextInput
                                        placeholder="Room name"
                                        value={hostName}
                                        onChange={(e) => setHostName(e.currentTarget.value)}
                                        size={sz}
                                        style={{ flex: 1 }}
                                    />
                                    <Button size={sz} onClick={handleHost} disabled={!hostName.trim() || busy} loading={busy}>
                                        Host
                                    </Button>
                                </Group>
                                <Divider />
                                <Group justify="space-between">
                                    <Text size="sm" fw={500}>Public rooms</Text>
                                    <Button size={sz} variant="subtle" onClick={refreshRooms} loading={loadingList}>
                                        Refresh
                                    </Button>
                                </Group>
                                <ScrollArea h={scrollH}>
                                    {rooms.length === 0 && !loadingList && (
                                        <Text size="xs" c="dimmed" ta="center" py="md">
                                            No public rooms.
                                        </Text>
                                    )}
                                    {rooms.map((r) => (
                                        <Group
                                            key={r.id}
                                            justify="space-between"
                                            py={mobile ? 10 : 4}
                                            style={{ cursor: 'pointer', minHeight: mobile ? 44 : undefined }}
                                            onClick={() => handleJoin(r.id)}
                                        >
                                            <Stack gap={0}>
                                                <Text size={sz} fw={500}>{r.name}</Text>
                                                <Text size="xs" c="dimmed">
                                                    {r.hostName || 'anon'} · {r.participantCount}p
                                                </Text>
                                            </Stack>
                                            <Badge size={sz}>join</Badge>
                                        </Group>
                                    ))}
                                </ScrollArea>
                                <Divider />
                                <Text size="sm" fw={500}>Join by id</Text>
                                <Group gap={6}>
                                    <TextInput
                                        placeholder="Room id"
                                        value={joinId}
                                        onChange={(e) => setJoinId(e.currentTarget.value)}
                                        size={sz}
                                        style={{ flex: 1 }}
                                    />
                                    <Button size={sz} onClick={() => handleJoin(joinId.trim())} disabled={!joinId.trim() || busy}>
                                        Join
                                    </Button>
                                </Group>
                            </>
                        )}
                    </Stack>
                </Popover.Dropdown>
            </Popover>
        </div>
    );
}
