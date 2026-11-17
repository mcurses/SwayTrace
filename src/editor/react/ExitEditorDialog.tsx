import React from 'react';
import { Button, Group, Modal, Stack, Text } from '@mantine/core';

export type ExitDialogChoice = 'save' | 'discard' | 'stay';

/**
 * E63.6 — asked when the editor is left with unsaved changes. A dialog of
 * the app, never the browser's own question.
 */
export function ExitEditorBody(props: { trackName: string; onChoice: (choice: ExitDialogChoice) => void }): React.ReactElement {
    const name = props.trackName || 'this track';
    return (
        <Stack gap="md">
            <Text>{`"${name}" has changes that are not saved. Save them before leaving the editor?`}</Text>
            <Group justify="flex-end" gap="sm">
                <Button variant="default" onClick={() => props.onChoice('stay')} data-autofocus data-testid="exit-stay">Stay</Button>
                <Button color="red" variant="light" onClick={() => props.onChoice('discard')} data-testid="exit-discard">Discard and exit</Button>
                <Button onClick={() => props.onChoice('save')} data-testid="exit-save">Save and exit</Button>
            </Group>
        </Stack>
    );
}

export function ExitEditorDialog(props: { opened: boolean; trackName: string; onChoice: (choice: ExitDialogChoice) => void }): React.ReactElement {
    return (
        <Modal opened={props.opened} onClose={() => props.onChoice('stay')} title="Leave the editor?" centered zIndex={3000}>
            {props.opened && <ExitEditorBody trackName={props.trackName} onChoice={props.onChoice} />}
        </Modal>
    );
}
