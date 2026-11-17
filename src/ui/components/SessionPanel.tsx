import React, { useEffect, useState } from 'react';
import { Popover, Button, Stack, Group, Text, TextInput, Loader, Divider, ScrollArea, Select, Checkbox, Collapse } from '@mantine/core';
import Pill from './Pill';
import { RoomController } from '../../net/RoomController';
import { RoomSummary, SessionClient } from '../../net/SessionClient';
import { isTouchDevice } from '../../runtime/MobileEnv';
import type { GameEventBus } from '../../runtime/events/GameEvents';
import type { RacePhase } from '../../server/raceMachine';
import { copyInvite, hostMayShare, hostPublishQuestion, inviteUrl, InviteResult, PublishQuestion } from '../sessionMessages';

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
    /**
     * E61.5 — the current track when it only exists in this browser (so
     * hosting would have to share it publicly); null for built-in and
     * already shared tracks.
     */
    localTrackToPublish?: () => { name: string } | null;
    /** E61.5 — sharing a track needs an account. */
    isSignedIn?: () => boolean;
    /** E65.7 — false when the server offers no sign-in, so sharing is not available. */
    signInOffered?: boolean;
    /** E53.4 — race phase updates drive the Start-race affordance. */
    events?: GameEventBus | null;
    /** E54.1 — car list for the fixed-car policy dropdown. */
    carTypes?: string[];
    /** E57.1 — render the body inline (no popover) — MainMenu Play tab. */
    inline?: boolean;
}

export default function SessionPanel({ controller, client, visible = true, currentTrackName, publishCurrentTrackIfLocal, localTrackToPublish, isSignedIn, signInOffered = true, events, carTypes = [], inline = false }: Props) {
    const [room, setRoom] = useState<RoomSummary | null>(controller?.room ?? null);
    const [opened, setOpened] = useState(false);
    const [rooms, setRooms] = useState<RoomSummary[]>([]);
    const [loadingList, setLoadingList] = useState(false);
    const [hostName, setHostName] = useState('');
    const [joinId, setJoinId] = useState('');
    const [busy, setBusy] = useState(false);
    const [joinError, setJoinError] = useState<string | null>(null);
    // E61.5 — what happened: invite copy, race start, room list, publish question.
    const [invite, setInvite] = useState<InviteResult | null>(null);
    const [raceError, setRaceError] = useState<string | null>(null);
    const [roomsError, setRoomsError] = useState<string | null>(null);
    const [publishQuestion, setPublishQuestion] = useState<PublishQuestion | null>(null);
    // E53.4 — server race phase (lobby when no race exists / after leave).
    const [racePhase, setRacePhase] = useState<RacePhase>('lobby');

    useEffect(() => {
        if (!events) return;
        return events.on('race:updated', (ev) => setRacePhase(ev.race.phase));
    }, [events]);

    // Leaving a room clears the race (no event fires) — reset the phase
    // so a freshly hosted room starts with a usable Start-race button.
    useEffect(() => {
        if (!room) setRacePhase('lobby');
    }, [room]);

    // E54.1 — host settings editor state.
    const [settingsOpen, setSettingsOpen] = useState(false);
    const [settingsError, setSettingsError] = useState<string | null>(null);

    async function patchSettings(patch: Parameters<NonNullable<typeof client>['updateRoomSettings']>[1]) {
        if (!client || !room) return;
        setSettingsError(null);
        const r = await client.updateRoomSettings(room.id, patch);
        if (r.ok === false) setSettingsError(r.reason);
        else setRoom(controller?.room ?? room); // push updates land via applyPushedEvent
    }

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
            setRoomsError(client.roomListError);
        } finally {
            setLoadingList(false);
        }
    }

    async function handleHost(answered = false) {
        // P115 — double-tap guard. The original code only relied on
        // Mantine's `loading={busy}` button-disabled state, but on
        // touch the tap can register before the React re-render lands.
        if (!controller || busy) return;
        // E58.1 — hosting must be one click: empty name gets a default.
        const roomName = hostName.trim() || 'Race room';
        // E61.5 — a track that only exists in this browser is never
        // shared without asking; signed out, it cannot be shared at all.
        const question = hostPublishQuestion(localTrackToPublish?.() ?? null, isSignedIn?.() ?? false, signInOffered);
        if (question && !answered) {
            setJoinError(null);
            setPublishQuestion(question);
            return;
        }
        setPublishQuestion(null);
        const mayPublish = hostMayShare(question);
        setBusy(true);
        setJoinError(null);
        try {
            // P094 — publish a local-only `custom_*` first so joiners
            // can auto-download via fetchSharedTrack. Returns the
            // trackId the room should use (swapped to `shared_*` for
            // custom tracks, untouched for built-ins / already-shared).
            let trackToUse = currentTrackName ?? '';
            if (publishCurrentTrackIfLocal && mayPublish) {
                try { trackToUse = await publishCurrentTrackIfLocal(); } catch { /* fall back to currentTrackName */ }
            }
            const result = await controller.host(roomName, trackToUse || undefined);
            // P115 — only close the form if the server actually
            // confirmed the room creation. Previously a null result
            // closed the popover silently and the user ended up back
            // in TEMP without any indication of why.
            if (!result) {
                setJoinError(client?.lastError ?? 'Could not create the room. Try again.');
                return;
            }
            setRoom(controller.room);
            setOpened(false);
            setHostName('');
        } catch (err) {
            setJoinError(err instanceof Error ? err.message : 'Host failed.');
        } finally {
            setBusy(false);
        }
    }

    async function handleJoin(id: string) {
        // P115 — double-tap guard so a second Join tap doesn't fire a
        // parallel joinRoom + onTrackChanged + loadTrack chain (which
        // appears to OOM on iOS).
        if (!controller || busy) return;
        const targetId = id.trim();
        if (!targetId) return;
        setBusy(true);
        setJoinError(null);
        try {
            const result = await controller.join(targetId);
            // P115 — only close the form if the join succeeded.
            // Pre-fix this branch always closed the popover even when
            // joinRoom returned null, which the user reported as
            // "first try instantly exits the session".
            if (!result) {
                setJoinError(client?.lastError ?? `Could not join "${targetId}". Refresh the room list and try again.`);
                return;
            }
            setRoom(controller.room);
            setOpened(false);
            setJoinId('');
        } catch (err) {
            setJoinError(err instanceof Error ? err.message : 'Join failed.');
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

    // E42.5 — Mantine sizes bumped on touch devices so every tap target
    // clears the 44 px guideline. P114 — on mobile we drop the Popover
    // wrapper entirely and render the host / rooms / join controls
    // INLINE inside the drawer's scrollable area. The popover variant
    // overflowed both above and below the 390 px viewport so the host
    // form and room list were literally unreachable.
    const mobile = isTouchDevice();
    // E57.1 — MainMenu embeds the body inline on desktop too.
    const inlineMode = mobile || inline;
    const sz = mobile ? 'md' : 'xs';
    const scrollH = mobile ? 200 : 160;

    const label = room
        ? (controller?.isHost ? `hosting "${room.name}"` : `in "${room.name}"`)
        : 'temp';
    const detail = room
        ? `${room.participantCount} player${room.participantCount === 1 ? '' : 's'}`
        : 'only you';

    // Auto-fetch the public-room list on first mount when inlined so
    // the user sees rooms without an extra Refresh tap.
    useEffect(() => {
        if (inlineMode && !room) void refreshRooms();
    }, [inlineMode]);

    // E54.3 — auto-refresh the browse list every 5 s while it's visible
    // (popover open on desktop, always inline on mobile) and we're not
    // in a room.
    useEffect(() => {
        const browsing = !room && (opened || inlineMode);
        if (!browsing) return;
        const iv = window.setInterval(() => { void refreshRooms(); }, 5000);
        return () => window.clearInterval(iv);
    }, [room, opened, inlineMode]);

    function raceStatusLabel(r: RoomSummary): string {
        const st = r.raceStatus;
        if (!st || st.phase === 'lobby') return 'lobby';
        if (st.phase === 'racing') {
            const total = Math.ceil(st.msRemaining / 1000);
            const m = Math.floor(total / 60);
            const s = total - m * 60;
            return `racing — ${m}:${String(s).padStart(2, '0')} left`;
        }
        return st.phase; // countdown / results
    }

    const body = (
        <Stack gap="sm">
            {room ? (
                <>
                    <Text size="sm" fw={500}>
                        {controller?.isHost ? 'You are hosting' : `Joined ${room.name}`}
                    </Text>
                    <Text size="xs" c="dimmed">
                        Host: {room.hostName || 'anon'} · {room.participantCount} players · id {room.id}
                    </Text>
                    {/* E54.3 — shareable join link (any member). */}
                    <Button
                        data-testid="copy-invite"
                        size={sz}
                        variant="default"
                        onClick={async () => {
                            const url = inviteUrl(window.location.origin, room.id);
                            setInvite(await copyInvite(navigator.clipboard, url));
                        }}
                    >
                        Copy invite link
                    </Button>
                    {invite && (
                        <Stack gap={4}>
                            <Text size="xs" c={invite.copied ? 'green' : 'yellow'} data-testid="invite-status" role="status">
                                {invite.text}
                            </Text>
                            <TextInput
                                data-testid="invite-link"
                                aria-label="Invite link"
                                size={sz}
                                readOnly
                                value={invite.url}
                                onFocus={(e) => e.currentTarget.select()}
                            />
                        </Stack>
                    )}
                    {/* E54.1 — host-only room settings (duration, players, car policy, visibility). */}
                    {controller?.isHost && (
                        <>
                            <Button
                                data-testid="room-settings-toggle"
                                size={sz}
                                variant="default"
                                onClick={() => setSettingsOpen((o) => !o)}
                            >
                                Room settings {settingsOpen ? '▴' : '▾'}
                            </Button>
                            <Collapse in={settingsOpen}>
                                <Stack gap={6} data-testid="room-settings">
                                    {settingsError && (
                                        <Text size="xs" c="red" data-testid="settings-error">{settingsError}</Text>
                                    )}
                                    <Select
                                        label="Race duration"
                                        size={sz}
                                        data={[
                                            { value: '60000', label: '1 minute' },
                                            { value: '120000', label: '2 minutes' },
                                            { value: '180000', label: '3 minutes' },
                                            { value: '300000', label: '5 minutes' },
                                            { value: '600000', label: '10 minutes' },
                                        ]}
                                        value={String(room.settings?.raceDurationMs ?? 180000)}
                                        onChange={(v) => { if (v) void patchSettings({ raceDurationMs: Number(v) }); }}
                                    />
                                    <Select
                                        label="Max players"
                                        size={sz}
                                        data={['2', '4', '6', '8', '12', '16']}
                                        value={String(room.settings?.maxPlayers ?? 8)}
                                        onChange={(v) => { if (v) void patchSettings({ maxPlayers: Number(v) }); }}
                                    />
                                    <Select
                                        label="Car policy"
                                        size={sz}
                                        data={[
                                            { value: 'any', label: 'Any car' },
                                            ...carTypes.map((c) => ({ value: `fixed:${c}`, label: `Everyone drives ${c}` })),
                                        ]}
                                        value={room.settings?.carPolicy ?? 'any'}
                                        onChange={(v) => { if (v) void patchSettings({ carPolicy: v }); }}
                                    />
                                    <Checkbox
                                        label="Listed publicly"
                                        size={sz}
                                        checked={room.isPublic !== false}
                                        onChange={(e) => void patchSettings({ isPublic: e.currentTarget.checked })}
                                    />
                                </Stack>
                            </Collapse>
                        </>
                    )}
                    {/* E53.4 — race controls. Host starts; everyone else waits. */}
                    {controller?.isHost ? (
                        <Button
                            data-testid="start-race"
                            size={sz}
                            color="green"
                            disabled={racePhase !== 'lobby' || busy}
                            onClick={async () => {
                                if (!client || !room) return;
                                setBusy(true);
                                setRaceError(null);
                                try {
                                    const started = await client.startRace(room.id);
                                    if (!started) setRaceError(client.lastError ?? "Couldn't start the race. Try again.");
                                } finally { setBusy(false); }
                            }}
                        >
                            {racePhase === 'lobby' ? 'Start race' : `Race ${racePhase}…`}
                        </Button>
                    ) : (
                        racePhase === 'lobby' && (
                            <Text size="xs" c="dimmed" data-testid="waiting-for-host">
                                waiting for the host to start a race…
                            </Text>
                        )
                    )}
                    {raceError && (
                        <Text size="sm" c="red" fw={500} data-testid="race-start-error" role="alert">
                            {raceError}
                        </Text>
                    )}
                    <Button color="red" variant="default" size={sz} onClick={handleLeave} loading={busy}>
                        Leave room
                    </Button>
                </>
            ) : (
                <>
                    {joinError && (
                        <Text size="sm" c="red" fw={500} data-testid="session-error" role="alert">
                            {joinError}
                        </Text>
                    )}
                    {publishQuestion && (
                        <Stack gap={6} data-testid="publish-question" role="alertdialog" aria-label="Share your track?"
                            style={{ border: '1px solid var(--mantine-color-yellow-6)', borderRadius: 8, padding: 10 }}>
                            <Text size="sm">{publishQuestion.text}</Text>
                            <Group gap={6}>
                                <Button size={sz} data-testid="publish-question-confirm" onClick={() => void handleHost(true)}>
                                    {publishQuestion.confirmLabel}
                                </Button>
                                <Button size={sz} variant="default" data-testid="publish-question-cancel"
                                    onClick={() => setPublishQuestion(null)}>
                                    Cancel
                                </Button>
                            </Group>
                        </Stack>
                    )}
                    <Text size="sm" fw={500}>Host new room</Text>
                    <Group gap={6} wrap="nowrap">
                        <TextInput
                            placeholder="Room name (optional)"
                            value={hostName}
                            onChange={(e) => setHostName(e.currentTarget.value)}
                            size={sz}
                            style={{ flex: 1 }}
                        />
                        <Button size={sz} onClick={() => void handleHost()} disabled={busy} loading={busy} data-testid="host-button">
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
                        {roomsError && !loadingList && (
                            <Text size="xs" c="red" ta="center" py="md" data-testid="rooms-error" role="alert">
                                {roomsError}
                            </Text>
                        )}
                        {rooms.length === 0 && !loadingList && !roomsError && (
                            <Text size="xs" c="dimmed" ta="center" py="md">
                                No public rooms right now. Host one and send a friend the invite link.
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
                                        {r.hostName || 'anon'} · {r.participantCount}/{r.settings?.maxPlayers ?? '?'} players
                                        {r.trackName ? ` · ${r.trackName}` : ''} · {raceStatusLabel(r)}
                                    </Text>
                                </Stack>
                                <Pill size={sz} tone="accent">join</Pill>
                            </Group>
                        ))}
                    </ScrollArea>
                    <Divider />
                    <Text size="sm" fw={500}>Join by id</Text>
                    <Group gap={6} wrap="nowrap">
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
    );

    // Inline (MainMenu tab / mobile): body without the popover chrome.
    if (inlineMode) {
        return (
            <div data-testid="session-panel" style={{ width: '100%' }}>
                <Group gap={6} mb="xs">
                    <Text size="sm" fw={500}>Session:</Text>
                    <Pill size={sz} tone={room ? 'good' : 'neutral'}>{label}</Pill>
                    <Text size="sm" c="dimmed">· {detail}</Text>
                </Group>
                {body}
            </div>
        );
    }

    return (
        <div data-testid="session-panel">
            <Popover opened={opened} onChange={setOpened} position="bottom-start" withinPortal width={320}>
                <Popover.Target>
                    <Button
                        variant="default"
                        size={sz}
                        onClick={() => {
                            setOpened((o) => !o);
                            if (!opened) void refreshRooms();
                        }}
                    >
                        <Group gap={6}>
                            <Text size={sz} fw={500}>Session:</Text>
                            <Pill size={sz} tone={room ? 'good' : 'neutral'}>{label}</Pill>
                            <Text size={sz} c="dimmed">· {detail}</Text>
                        </Group>
                    </Button>
                </Popover.Target>
                <Popover.Dropdown w={320}>
                    {body}
                </Popover.Dropdown>
            </Popover>
        </div>
    );
}
