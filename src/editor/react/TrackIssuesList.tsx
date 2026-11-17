import React from 'react';
import { Button, Paper, Stack, Text } from '@mantine/core';
import type { TrackIssue } from '../trackValidation';
import { tokens } from '../../ui/theme';

/** E63.3 — what is wrong with the track, in plain words, under the action bar. */
export function TrackIssuesList(props: { issues: TrackIssue[]; onMakeBridge?: () => void }): React.ReactElement | null {
    if (props.issues.length === 0) return null;
    return (
        <Paper
            shadow="md"
            radius="md"
            p={8}
            mt={6}
            withBorder
            data-testid="track-issues"
            style={{ backgroundColor: tokens.panelBg, maxWidth: 520 }}
        >
            <Stack gap={4}>
                {props.issues.map(issue => (
                    <Stack key={issue.code} gap={2}>
                        <Text size="xs" c={issue.severity === 'blocker' ? 'red.4' : 'yellow.4'}>
                            {issue.message}
                        </Text>
                        {issue.code === 'self-crossing' && props.onMakeBridge && (
                            <>
                                <Button
                                    size="compact-xs"
                                    variant="light"
                                    onClick={props.onMakeBridge}
                                    data-testid="make-bridge"
                                    style={{ alignSelf: 'flex-start' }}
                                >
                                    Make this a bridge
                                </Button>
                                <Text size="xs" c="dimmed">
                                    Select the points of the piece that should go over (Select tool, drag a box around them), then click.
                                </Text>
                            </>
                        )}
                    </Stack>
                ))}
            </Stack>
        </Paper>
    );
}
