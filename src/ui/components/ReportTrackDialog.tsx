import React, { useEffect, useState } from 'react';
import { Button, Group, Loader, Modal, Stack, Text } from '@mantine/core';
import { reportSharedTrack, type ReportOutcome } from '../../net/TrackSharingClient';
import { fetchProviders, loginUrl } from '../../net/AuthClient';
import { providerLabel, signInProviders } from '../../net/signInProviders';

/**
 * S63.9 — report a community track to the moderators. Asked in a dialog of
 * the app; each answer of the server is said in plain words.
 */
export type ReportStep =
    | { kind: 'ask' }
    | { kind: 'sending' }
    | { kind: 'answer'; outcome: ReportOutcome };

export function reportOutcomeText(outcome: ReportOutcome): string {
    switch (outcome.kind) {
        case 'reported':
            if (outcome.alreadyReported) return 'You reported this track before. Your earlier report is still on the moderators\' list; it counts once.';
            if (outcome.quarantined) return 'Thanks. Your report reached the moderators\' list. Several players reported this track, so it is hidden from the community list until a moderator looks at it.';
            return 'Thanks. Your report reached the moderators\' list.';
        case 'sign-in':
            return 'Sign in to report a track, so moderators can tell real reports from noise.';
        case 'own-track':
            return 'This is your own track, so you cannot report it.';
        case 'gone':
            return 'This track is no longer on the server.';
        case 'failed':
            return `The server did not take the report: ${outcome.reason}`;
        case 'unreachable':
            return "Can't reach the track server. Check your connection and try again.";
    }
}

export interface ReportTrackBodyProps {
    trackName: string;
    step: ReportStep;
    providers: string[];
    onReport: () => void;
    onSignIn: (provider: string) => void;
    onClose: () => void;
}

export function ReportTrackBody({ trackName, step, providers, onReport, onSignIn, onClose }: ReportTrackBodyProps): React.ReactElement {
    if (step.kind === 'ask') {
        return (
            <Stack gap="md">
                <Text size="sm">{`Report "${trackName}" to the moderators? Do this for a track that is offensive, broken on purpose, or not what its name says.`}</Text>
                <Group justify="flex-end" gap="sm">
                    <Button variant="default" onClick={onClose}>Cancel</Button>
                    <Button color="red" onClick={onReport} data-autofocus data-testid="report-send">Report</Button>
                </Group>
            </Stack>
        );
    }
    if (step.kind === 'sending') {
        return <Group justify="center"><Loader size="sm" /></Group>;
    }
    const signIn = step.outcome.kind === 'sign-in';
    const offered = signInProviders(providers);
    return (
        <Stack gap="md">
            <Text size="sm" data-testid="report-answer">{reportOutcomeText(step.outcome)}</Text>
            {signIn && offered.length === 0 && (
                <Text size="sm" c="dimmed">Sign-in is not set up on this server.</Text>
            )}
            <Group justify="flex-end" gap="sm">
                <Button variant="default" onClick={onClose}>Close</Button>
                {signIn && offered.map((p) => (
                    <Button key={p} onClick={() => onSignIn(p)}>{`Sign in with ${providerLabel(p)}`}</Button>
                ))}
            </Group>
        </Stack>
    );
}

export function ReportTrackDialog(props: { track: { id: string; name: string } | null; onClose: () => void }): React.ReactElement {
    const { track, onClose } = props;
    const [step, setStep] = useState<ReportStep>({ kind: 'ask' });
    const [providers, setProviders] = useState<string[]>([]);

    useEffect(() => {
        setStep({ kind: 'ask' });
    }, [track?.id]);

    const send = async (): Promise<void> => {
        if (!track) return;
        setStep({ kind: 'sending' });
        const outcome = await reportSharedTrack(track.id);
        if (outcome.kind === 'sign-in') {
            setProviders(signInProviders(await fetchProviders()));
        }
        setStep({ kind: 'answer', outcome });
    };

    return (
        <Modal opened={track !== null} onClose={onClose} title="Report track" centered zIndex={3000}>
            {track && (
                <ReportTrackBody
                    trackName={track.name}
                    step={step}
                    providers={providers}
                    onReport={() => { void send(); }}
                    onSignIn={(p) => window.location.assign(loginUrl(p))}
                    onClose={onClose}
                />
            )}
        </Modal>
    );
}
