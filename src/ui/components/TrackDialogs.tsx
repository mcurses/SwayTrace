import React, { useState } from 'react';
import { Button, Group, Modal, Stack, Text, TextInput } from '@mantine/core';
import { cleanTrackName, deleteConfirmMessage } from '../trackManagerActions';

/** E63.1 — rename and delete ask here, not through the browser's prompt and confirm. */
export function RenameTrackBody(props: { currentName: string; onSubmit: (name: string) => void; onCancel: () => void }): React.ReactElement {
    const [value, setValue] = useState(props.currentName);
    const cleaned = cleanTrackName(value, props.currentName);
    return (
        <form onSubmit={(e) => { e.preventDefault(); if (cleaned) props.onSubmit(cleaned); }}>
            <Stack gap="md">
                <TextInput
                    label="Track name"
                    data-testid="rename-track-input"
                    data-autofocus
                    value={value}
                    maxLength={60}
                    onChange={(e) => setValue(e.currentTarget.value)}
                />
                <Group justify="flex-end" gap="sm">
                    <Button variant="default" onClick={props.onCancel}>Cancel</Button>
                    <Button type="submit" disabled={!cleaned} data-testid="rename-track-ok">Rename</Button>
                </Group>
            </Stack>
        </form>
    );
}

export function DeleteTrackBody(props: { displayName: string; onConfirm: () => void; onCancel: () => void }): React.ReactElement {
    return (
        <Stack gap="md">
            <Text>{deleteConfirmMessage([props.displayName])}</Text>
            <Group justify="flex-end" gap="sm">
                <Button variant="default" onClick={props.onCancel} data-autofocus>Keep it</Button>
                <Button color="red" onClick={props.onConfirm} data-testid="delete-track-ok">Delete</Button>
            </Group>
        </Stack>
    );
}

export type TrackDialogState =
    | { kind: 'rename'; id: string; displayName: string }
    | { kind: 'delete'; id: string; displayName: string }
    | null;

export function TrackDialogs(props: {
    state: TrackDialogState;
    onClose: () => void;
    onRename: (id: string, name: string) => void;
    onDelete: (id: string) => void;
}): React.ReactElement {
    const s = props.state;
    return (
        <>
            <Modal opened={s?.kind === 'rename'} onClose={props.onClose} title="Rename track" centered zIndex={3000}>
                {s?.kind === 'rename' && (
                    <RenameTrackBody key={s.id} currentName={s.displayName} onCancel={props.onClose}
                                     onSubmit={(name) => props.onRename(s.id, name)} />
                )}
            </Modal>
            <Modal opened={s?.kind === 'delete'} onClose={props.onClose} title="Delete track" centered zIndex={3000}>
                {s?.kind === 'delete' && (
                    <DeleteTrackBody displayName={s.displayName} onCancel={props.onClose}
                                     onConfirm={() => props.onDelete(s.id)} />
                )}
            </Modal>
        </>
    );
}
