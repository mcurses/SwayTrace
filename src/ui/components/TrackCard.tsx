import React from 'react';
import { ActionIcon, Card, Group, Image, Menu, Skeleton, Text } from '@mantine/core';
import {
    IconCopy, IconDots, IconDownload, IconEdit, IconLink, IconPencil, IconPlayerPlay, IconTrash,
} from '@tabler/icons-react';
import { TrackActionId, TrackKind, trackMenuActions } from '../trackManagerActions';
import Pill from './Pill';
import { cardActivation } from '../cardActivation';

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
 * be done to this track. Clicking the picture plays it; so does Enter or
 * Space when the picture has keyboard focus (E64.3).
 */
export default function TrackCard({ id, displayName, type, isCurrent, thumbnail, onAction }: Props): React.ReactElement {
    return (
        <Card padding="xs" withBorder data-testid={`track-card-${id}`}>
            <Card.Section
                // The card clips its edge, so the focus ring is drawn inside the picture.
                style={{ cursor: 'pointer', outlineOffset: -3 }}
                data-testid={`track-play-${id}`}
                onClick={() => onAction('play')}
                title={`Play ${displayName}`}
                {...cardActivation(`Play ${displayName}`, () => onAction('play'))}
            >
                {thumbnail ? <Image src={thumbnail} height={120} alt={displayName} /> : <Skeleton height={120} />}
            </Card.Section>
            <Group justify="space-between" wrap="nowrap" mt="xs" gap={4}>
                <Text size="sm" fw={600} ff="heading" lineClamp={1}>{displayName}</Text>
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
                <Pill tone={type === 'custom' ? 'accent' : 'neutral'}>{type === 'custom' ? 'yours' : 'built-in'}</Pill>
                {isCurrent && <Pill tone="good">driving now</Pill>}
            </Group>
        </Card>
    );
}
