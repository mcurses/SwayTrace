/**
 * Shared widgets used by Inspector + TrackSettingsPanel + future
 * tabbed editor panels. Extracted from Inspector.tsx in E33.1 so the
 * Track Settings panel can move to its own file without circular
 * imports.
 */
import React from 'react';
import { Group, Slider, Stack, Text } from '@mantine/core';

export function LabeledSlider(props: {
    label: string;
    value: number;
    min: number;
    max: number;
    step?: number;
    disabled?: boolean;
    onChange: (value: number) => void;
    format?: (value: number) => string;
}): React.ReactElement {
    const { label, value, min, max, step, disabled, onChange, format } = props;
    return (
        <Stack gap={2}>
            <Group justify="space-between" wrap="nowrap">
                <Text size="xs" c="dimmed">{label}</Text>
                <Text size="xs">{format ? format(value) : value.toString()}</Text>
            </Group>
            <Slider value={value} min={min} max={max} step={step} disabled={disabled}
                onChange={onChange} size="xs" />
        </Stack>
    );
}

// Mantine number inputs return string | number; coerce safely.
export function toNum(v: string | number, fallback: number): number {
    if (typeof v === 'number') return v;
    const parsed = parseFloat(v);
    return Number.isFinite(parsed) ? parsed : fallback;
}
