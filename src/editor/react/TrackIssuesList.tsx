import React from 'react';
import { Paper, Stack, Text } from '@mantine/core';
import type { TrackIssue } from '../trackValidation';

/** E63.3 — what is wrong with the track, in plain words, under the action bar. */
export function TrackIssuesList(props: { issues: TrackIssue[] }): React.ReactElement | null {
    if (props.issues.length === 0) return null;
    return (
        <Paper
            shadow="md"
            radius="md"
            p={8}
            mt={6}
            withBorder
            data-testid="track-issues"
            style={{ backgroundColor: 'rgba(20, 22, 28, 0.92)', maxWidth: 520 }}
        >
            <Stack gap={4}>
                {props.issues.map(issue => (
                    <Text key={issue.code} size="xs" c={issue.severity === 'blocker' ? 'red.4' : 'yellow.4'}>
                        {issue.message}
                    </Text>
                ))}
            </Stack>
        </Paper>
    );
}
