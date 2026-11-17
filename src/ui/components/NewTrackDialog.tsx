import React, { useState } from 'react';
import { Button, Group, Modal, Radio, Select, Stack, Text } from '@mantine/core';

/** E63.2 — how a new track starts. */
export type NewTrackPick =
    | { kind: 'empty' }
    | { kind: 'loop' }
    | { kind: 'builtin'; id: string };

export interface BuiltinOption { id: string; displayName: string }

export function NewTrackBody(props: {
    builtins: BuiltinOption[];
    onCreate: (pick: NewTrackPick) => void;
    onCancel: () => void;
}): React.ReactElement {
    const [kind, setKind] = useState<NewTrackPick['kind']>('loop');
    const [builtinId, setBuiltinId] = useState<string | null>(props.builtins[0]?.id ?? null);
    const canCreate = kind !== 'builtin' || builtinId !== null;
    const create = (): void => {
        if (kind === 'builtin') {
            if (builtinId) props.onCreate({ kind, id: builtinId });
            return;
        }
        props.onCreate({ kind });
    };
    return (
        <Stack gap="md">
            <Radio.Group value={kind} onChange={(v) => setKind(v as NewTrackPick['kind'])}>
                <Stack gap="sm">
                    <Radio value="loop" data-testid="new-track-loop" label="Simple loop"
                           description="A ready-made oval with a start line. Change it from there." />
                    <Radio value="empty" data-testid="new-track-empty" label="Empty track"
                           description="Start from nothing and place the points yourself." />
                    <Radio value="builtin" data-testid="new-track-builtin" label="Copy of a built-in track"
                           description="The built-in track stays as it is; you edit the copy."
                           disabled={props.builtins.length === 0} />
                </Stack>
            </Radio.Group>
            {kind === 'builtin' && (
                <Select
                    label="Built-in track"
                    data={props.builtins.map(b => ({ value: b.id, label: b.displayName }))}
                    value={builtinId}
                    onChange={setBuiltinId}
                    allowDeselect={false}
                    comboboxProps={{ zIndex: 3100 }}
                    data-testid="new-track-builtin-picker"
                />
            )}
            <Text size="xs" c="dimmed">The track opens in the editor and is stored when you save it.</Text>
            <Group justify="flex-end" gap="sm">
                <Button variant="default" onClick={props.onCancel}>Cancel</Button>
                <Button onClick={create} disabled={!canCreate} data-testid="new-track-create">Open in editor</Button>
            </Group>
        </Stack>
    );
}

export function NewTrackDialog(props: {
    opened: boolean;
    builtins: BuiltinOption[];
    onCreate: (pick: NewTrackPick) => void;
    onClose: () => void;
}): React.ReactElement {
    return (
        <Modal opened={props.opened} onClose={props.onClose} title="New track" centered zIndex={3000}>
            {props.opened && <NewTrackBody builtins={props.builtins} onCreate={props.onCreate} onCancel={props.onClose} />}
        </Modal>
    );
}
