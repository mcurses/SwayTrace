import React from 'react';
import { Button, Group } from '@mantine/core';
import { IconPlus, IconSearch, IconUpload } from '@tabler/icons-react';
import { TOOLBAR_ACTIONS, ToolbarActionId } from '../trackManagerActions';

const ICONS: Record<ToolbarActionId, React.ReactNode> = {
    new: <IconPlus size={16} />,
    import: <IconUpload size={16} />,
    browse: <IconSearch size={16} />,
};

interface Props {
    onAction: (id: ToolbarActionId) => void;
    browseLoading?: boolean;
}

/** E63.1 — the track manager's whole toolbar. Per-track actions live on the track's card. */
export default function TrackManagerToolbar({ onAction, browseLoading }: Props): React.ReactElement {
    return (
        <Group gap="sm">
            {TOOLBAR_ACTIONS.map((a) => (
                <Button
                    key={a.id}
                    data-testid={`track-toolbar-${a.id}`}
                    variant={a.id === 'new' ? 'filled' : 'default'}
                    leftSection={ICONS[a.id]}
                    loading={a.id === 'browse' && browseLoading}
                    onClick={() => onAction(a.id)}
                >
                    {a.label}
                </Button>
            ))}
        </Group>
    );
}
