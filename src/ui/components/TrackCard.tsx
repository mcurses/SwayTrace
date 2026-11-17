import React from 'react';
import { ActionIcon, Badge, Card, Group, Image, Menu, Skeleton, Text } from '@mantine/core';
import {
    IconCopy, IconDots, IconDownload, IconEdit, IconLink, IconPencil, IconPlayerPlay, IconTrash,
} from '@tabler/icons-react';
import { TrackActionId, TrackKind, trackMenuActions } from '../trackManagerActions';

const ICONS: Record<TrackActionId, React.ReactNode> = {
    play: <IconPlayerPlay size={14} />,
    edit: <IconEdit size={14} />,
    rename: <IconPencil size={14} />,
    duplicate: <IconCopy size={14} />,
    publish: <IconLink size={14} />,
    export: <IconDownload size={14} />,
    delete: <IconTrash size={14} />,
};

interface Props {
    id: string;
    displayName: string;
    type: TrackKind;
    isCurrent: boolean;
    thumbnail: string | undefined;
    onAction: (action: TrackActionId) => void;
}

/**
 * E63.1 — one track: picture, name, and a menu with everything that can
 * be done to this track. Clicking the picture plays it.
 */
export default function TrackCard({ id, displayName, type, isCurrent, thumbnail, onAction }: Props): React.ReactElement {
    return (
        <Card padding="xs" withBorder data-testid={`track-card-${id}`}>
            <Card.Section
                style={{ cursor: 'pointer' }}
                data-testid={`track-play-${id}`}
                onClick={() => onAction('play')}
                title={`Play ${displayName}`}
            >
                {thumbnail ? <Image src={thumbnail} height={120} alt={displayName} /> : <Skeleton height={120} />}
            </Card.Section>
            <Group justify="space-between" wrap="nowrap" mt="xs" gap={4}>
                <Text size="sm" fw={500} lineClamp={1}>{displayName}</Text>
                <Menu position="bottom-end" withinPortal>
                    <Menu.Target>
                        <ActionIcon size="sm" variant="subtle" color="gray" aria-label={`Actions for ${displayName}`}
                                    data-testid={`track-menu-${id}`}>
                            <IconDots size={16} />
                        </ActionIcon>
                    </Menu.Target>
                    <Menu.Dropdown>
                        {trackMenuActions(type).map((a) => (
                            <Menu.Item
                                key={a.id}
                                data-testid={`track-action-${a.id}`}
                                color={a.danger ? 'red' : undefined}
                                leftSection={ICONS[a.id]}
                                onClick={() => onAction(a.id)}
                            >
                                {a.label}
                            </Menu.Item>
                        ))}
                    </Menu.Dropdown>
                </Menu>
            </Group>
            <Group gap={4} mt={4}>
                <Badge size="xs" color={type === 'custom' ? 'blue' : 'gray'}>{type === 'custom' ? 'yours' : 'built-in'}</Badge>
                {isCurrent && <Badge size="xs" color="green" variant="light">driving now</Badge>}
            </Group>
        </Card>
    );
}
