import React from 'react';
import { Button, Card, Group, Stack, Text } from '@mantine/core';
import { cardActivation } from '../cardActivation';
import Pill from './Pill';

interface Props {
    name: string;
    authorName?: string;
    createdAt?: number;
    /** Download the track and drive it. */
    onOpen: () => void;
    onReport: () => void;
}

/**
 * E64.3 — one shared track in the community list. The whole card downloads
 * and drives it (click, or Enter/Space when focused); Report is its own
 * button. Moved out of TrackManagerOverlay unchanged apart from the
 * keyboard props.
 */
export default function CommunityCard({ name, authorName, createdAt, onOpen, onReport }: Props): React.ReactElement {
    return (
        <Card
            padding="sm"
            style={{ cursor: 'pointer' }}
            data-testid="community-card"
            onClick={onOpen}
            {...cardActivation(`Download and drive ${name}`, onOpen)}
        >
            <Group justify="space-between">
                <Stack gap={2}>
                    <Text fw={600} ff="heading">{name}</Text>
                    <Text size="xs" c="dimmed">
                        {authorName ? `by ${authorName} · ` : ''}
                        {createdAt ? new Date(createdAt).toLocaleString() : ''}
                    </Text>
                </Stack>
                <Group gap="xs" wrap="nowrap">
                    <Pill tone="community">community</Pill>
                    <Button
                        size="compact-xs"
                        variant="subtle"
                        color="red"
                        data-testid="community-report"
                        title="Tell the moderators something is wrong with this track"
                        onClick={(e) => {
                            e.stopPropagation();
                            onReport();
                        }}
                    >
                        Report
                    </Button>
                </Group>
            </Group>
        </Card>
    );
}
