import React from 'react';
import { Button, Group, Modal, Stack, Text } from '@mantine/core';
import type { ConfirmRequest } from '../confirmCopy';

/**
 * E63.7 — the editor's one confirm dialog. It replaces the browser's
 * confirm(): the adapter opens it with a request and resolves the caller's
 * promise with the answer. Escape, the close button and Cancel all say no.
 */
export function ConfirmBody(props: {
    message: string;
    confirmLabel: string;
    cancelLabel?: string;
    danger?: boolean;
    onAnswer: (yes: boolean) => void;
}): React.ReactElement {
    return (
        <Stack gap="md">
            <Text>{props.message}</Text>
            <Group justify="flex-end" gap="sm">
                <Button variant="default" onClick={() => props.onAnswer(false)} data-autofocus data-testid="confirm-no">
                    {props.cancelLabel ?? 'Cancel'}
                </Button>
                <Button
                    color={props.danger ? 'red' : undefined}
                    onClick={() => props.onAnswer(true)}
                    data-testid="confirm-yes"
                >
                    {props.confirmLabel}
                </Button>
            </Group>
        </Stack>
    );
}

export function ConfirmDialog(props: { request: ConfirmRequest | null; onAnswer: (yes: boolean) => void }): React.ReactElement {
    const r = props.request;
    return (
        <Modal opened={r !== null} onClose={() => props.onAnswer(false)} title={r?.title ?? ''} centered zIndex={3000}>
            {r && (
                <ConfirmBody
                    message={r.message}
                    confirmLabel={r.confirmLabel}
                    cancelLabel={r.cancelLabel}
                    danger={r.danger}
                    onAnswer={props.onAnswer}
                />
            )}
        </Modal>
    );
}
