/**
 * E33.5 — compact replacement for the always-on player controls row.
 *
 * Renders a single gear icon button (BR slot); clicking opens a
 * Mantine Popover with name input, car select, track select, and the
 * Editor button. The full controls row used to occupy ~460×50 of
 * permanent screen real estate; the icon is ~30×30 and the popover
 * only appears on demand.
 */
import React, { useState } from 'react';
import { ActionIcon, Button, Group, Popover, Select, Stack, TextInput, Tooltip } from '@mantine/core';
import { IconSettings } from '@tabler/icons-react';
import Session from '../../components/Session/Session';
import { isTouchDevice } from '../../runtime/MobileEnv';
import AccountSection from './AccountSection';

interface Props {
    session: Session;
    carTypes: string[];
    tracks: { value: string; label: string }[];
    actions: {
        setPlayerName(name: string): void;
        setCarType(name: string): void;
        loadTrack(name: string): void;
        toggleEditor(): void;
    };
    /** E55.1 — non-null when the room's car policy locks everyone to this car. */
    lockedCar?: string | null;
}

export default function PlayerControlsButton({ session, carTypes, tracks, actions, lockedCar = null }: Props) {
    const [opened, setOpened] = useState(false);
    // P113 — on touch devices Mantine's `searchable` Select renders a
    // text input that focuses on open and pops up the soft keyboard,
    // which covers the dropdown and blocks the pick. Tap-to-pick is
    // the right pattern for short lists on mobile.
    const mobile = isTouchDevice();
    const sz = mobile ? 'md' : 'xs';

    return (
        <Popover opened={opened} onChange={setOpened} position="top-end" withArrow shadow="md" withinPortal>
            <Popover.Target>
                <Tooltip label="Player + track settings">
                    <ActionIcon
                        variant="default"
                        size="lg"
                        aria-label="Open player settings"
                        onClick={() => setOpened((o) => !o)}
                    >
                        <IconSettings size={18} />
                    </ActionIcon>
                </Tooltip>
            </Popover.Target>
            <Popover.Dropdown w={mobile ? 'target' as any : 260}>
                <Stack gap="xs">
                    <TextInput
                        label="Name"
                        size={sz}
                        value={session.playerName}
                        maxLength={8}
                        onChange={(e) => actions.setPlayerName(e.currentTarget.value.slice(0, 8))}
                    />
                    <Tooltip
                        label={`Room rule: everyone drives ${lockedCar}`}
                        disabled={!lockedCar}
                    >
                        <Select
                            label={lockedCar ? 'Car (locked by room)' : 'Car'}
                            size={sz}
                            value={session.carType}
                            data={carTypes.map((c) => ({ value: c, label: c }))}
                            onChange={(v) => v && actions.setCarType(v)}
                            searchable={!mobile}
                            allowDeselect={false}
                            disabled={!!lockedCar}
                            data-testid="car-select"
                        />
                    </Tooltip>
                    <Select
                        label="Track"
                        size={sz}
                        value={session.trackName}
                        data={tracks}
                        onChange={(v) => v && actions.loadTrack(v)}
                        searchable={!mobile}
                        allowDeselect={false}
                    />
                    {!mobile && (
                        <Group justify="flex-end" mt={4}>
                            <Button
                                size={sz}
                                color="blue"
                                onClick={() => {
                                    actions.toggleEditor();
                                    setOpened(false);
                                }}
                            >
                                Open editor
                            </Button>
                        </Group>
                    )}
                    {/* E56.4 — accounts gate uploads; sign-in lives here. */}
                    <AccountSection />
                </Stack>
            </Popover.Dropdown>
        </Popover>
    );
}
