import React, { useState } from 'react';
import { Anchor, Button, Group, Loader, Modal, Stack, Text, TextInput } from '@mantine/core';
import { publishConfirmLabel, publishDialogText, type PublishDialogState } from '../trackPublish';
import { providerLabel, signInProviders } from '../../net/signInProviders';

/**
 * S63.9 — the publish dialog. Its words come from `publishDialogText`; this
 * file only lays them out with the buttons each step needs.
 */
export interface PublishDialogProps {
    state: PublishDialogState;
    onConfirm: () => void;
    onSignIn: (provider: string) => void;
    onClose: () => void;
}

function CopyLink({ link }: { link: string }): React.ReactElement {
    const [copied, setCopied] = useState(false);
    const copy = (): void => {
        void navigator.clipboard?.writeText(link).then(() => setCopied(true), () => setCopied(false));
    };
    return (
        <Group gap="xs" wrap="nowrap">
            <TextInput value={link} readOnly style={{ flex: 1 }} data-testid="publish-link" onFocus={(e) => e.currentTarget.select()} />
            <Button variant="default" onClick={copy}>{copied ? 'Copied' : 'Copy'}</Button>
        </Group>
    );
}

export function PublishDialogBody({ state, onConfirm, onSignIn, onClose }: PublishDialogProps): React.ReactElement {
    const busy = state.step === 'checking' || state.step === 'publishing';
    return (
        <Stack gap="md">
            {publishDialogText(state).map((line) => <Text key={line} size="sm">{line}</Text>)}
            {busy && <Group justify="center"><Loader size="sm" /></Group>}
            {state.step === 'done' && (
                <>
                    <CopyLink link={state.link} />
                    <Anchor href={state.link} target="_blank" rel="noopener noreferrer" size="sm">Open the link</Anchor>
                </>
            )}
            <Group justify="flex-end" gap="sm">
                <Button variant="default" onClick={onClose} data-testid="publish-close">
                    {state.step === 'ready' || state.step === 'sign-in' ? 'Cancel' : 'Close'}
                </Button>
                {state.step === 'sign-in' && signInProviders(state.providers).map((p) => (
                    <Button key={p} onClick={() => onSignIn(p)} data-testid={`publish-signin-${p}`}>{`Sign in with ${providerLabel(p)}`}</Button>
                ))}
                {state.step === 'ready' && (
                    <Button onClick={onConfirm} data-autofocus data-testid="publish-confirm">{publishConfirmLabel(state)}</Button>
                )}
            </Group>
        </Stack>
    );
}

export function PublishDialog(props: Omit<PublishDialogProps, 'state'> & { state: PublishDialogState | null }): React.ReactElement {
    const { state, ...rest } = props;
    return (
        <Modal
            opened={state !== null}
            onClose={rest.onClose}
            title="Publish to the community"
            centered
            zIndex={3000}
            closeOnClickOutside={false}
        >
            {state && <PublishDialogBody state={state} {...rest} />}
        </Modal>
    );
}
