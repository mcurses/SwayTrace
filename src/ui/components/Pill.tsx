import React from 'react';
import { Badge, MantineSize } from '@mantine/core';
import { PILL_COLOR, PillTone } from '../theme';

interface PillProps {
    tone: PillTone;
    size?: MantineSize;
    children: React.ReactNode;
}

/**
 * E64.1 — the one pill of the UI (YOURS, BUILT-IN, DRIVING NOW, COMMUNITY,
 * room state, upload status). Pick the tone by meaning, never a colour, so
 * the same kind of pill looks the same in every place.
 */
export default function Pill({ tone, size = 'xs', children }: PillProps): React.ReactElement {
    return (
        <Badge size={size} variant="light" radius="xl" color={PILL_COLOR[tone]} data-pill={tone}>
            {children}
        </Badge>
    );
}
