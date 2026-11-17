import React from 'react';
import { Button, Group, Modal, Stack, Text } from '@mantine/core';

export type DraftDialogChoice = 'restore' | 'discard';

export interface DraftPromptInfo {
    trackName: string;
    savedAt: number;
}

/**
 * E63.5 — asked when the editor opens and unsaved work from an earlier
 * session is waiting. A dialog of the app; the creator must pick one.
 */
export function RestoreDraftBody(props: { info: DraftPromptInfo; onChoice: (choice: DraftDialogChoice) => void }): React.ReactElement {
    const name = props.info.trackName || 'this track';
    const when = new Date(props.info.savedAt).toLocaleString();
    return (
        <Stack gap="md">
            <Text>{`There is unsaved work on "${name}" from ${when}. It was kept when the editor was closed without saving.`}</Text>
            <Group justify="flex-end" gap="sm">
                <Button variant="default" onClick={() => props.onChoice('discard')} data-testid="draft-discard">Discard it</Button>
                <Button onClick={() => props.onChoice('restore')} data-autofocus data-testid="draft-restore">Restore unsaved work</Button>
            </Group>
        </Stack>
    );
}

export function RestoreDraftDialog(props: { info: DraftPromptInfo | null; onChoice: (choice: DraftDialogChoice) => void }): React.ReactElement {
    return (
        <Modal
            opened={props.info !== null}
            onClose={() => undefined}
            title="Restore unsaved work?"
            centered
            zIndex={3000}
            closeOnEscape={false}
            closeOnClickOutside={false}
            withCloseButton={false}
        >
            {props.info && <RestoreDraftBody info={props.info} onChoice={props.onChoice} />}
        </Modal>
    );
}
