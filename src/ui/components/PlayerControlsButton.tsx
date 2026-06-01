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
}

export default function PlayerControlsButton({ session, carTypes, tracks, actions }: Props) {
    const [opened, setOpened] = useState(false);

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
            <Popover.Dropdown w={260}>
                <Stack gap="xs">
                    <TextInput
                        label="Name"
                        size="xs"
                        value={session.playerName}
                        maxLength={8}
                        onChange={(e) => actions.setPlayerName(e.currentTarget.value.slice(0, 8))}
                    />
                    <Select
                        label="Car"
                        size="xs"
                        value={session.carType}
                        data={carTypes.map((c) => ({ value: c, label: c }))}
                        onChange={(v) => v && actions.setCarType(v)}
                        searchable
                        allowDeselect={false}
                    />
                    <Select
                        label="Track"
                        size="xs"
                        value={session.trackName}
                        data={tracks}
                        onChange={(v) => v && actions.loadTrack(v)}
                        searchable
                        allowDeselect={false}
                    />
                    <Group justify="flex-end" mt={4}>
                        <Button
                            size="xs"
                            color="blue"
                            onClick={() => {
                                actions.toggleEditor();
                                setOpened(false);
                            }}
                        >
                            Open editor
                        </Button>
                    </Group>
                </Stack>
            </Popover.Dropdown>
        </Popover>
    );
}
