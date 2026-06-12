/**
 * Shared widgets used by Inspector + TrackSettingsPanel + future
 * tabbed editor panels. Extracted from Inspector.tsx in E33.1 so the
 * Track Settings panel can move to its own file without circular
 * imports.
 */
import React from 'react';
import { Group, Popover, Slider, Stack, Text, UnstyledButton } from '@mantine/core';
import Sketch from '@uiw/react-color-sketch';

/**
 * P036 — Sketch-style color picker shown in a Mantine popover behind a
 * small swatch button. Moved here from Inspector.tsx in E45.4 so the
 * model import dialog + model panel can reuse it. `value` may be empty
 * (mixed selection) — the swatch reads as a checkerboard then.
 */
export function SketchColorPicker(props: {
    label: string;
    value: string;
    placeholder?: string;
    onChange: (hex: string) => void;
}): React.ReactElement {
    const seed = props.value || '#888888';
    const isMixed = !props.value;
    return (
        <Stack gap={2}>
            <Text size="xs" c="dimmed">{props.label}</Text>
            <Popover position="left-start" withArrow shadow="md" trapFocus>
                <Popover.Target>
                    <UnstyledButton
                        title={isMixed ? (props.placeholder ?? 'mixed') : props.value}
                        style={{
                            width: '100%',
                            height: 26,
                            borderRadius: 4,
                            border: '1px solid #444',
                            background: isMixed
                                ? 'repeating-conic-gradient(#666 0% 25%, #aaa 0% 50%) 50% / 12px 12px'
                                : props.value,
                            cursor: 'pointer',
                        }}
                    >
                        {isMixed
                            ? <Text size="xs" c="white" style={{ textShadow: '0 0 3px #000' }}>{props.placeholder ?? 'mixed'}</Text>
                            : null}
                    </UnstyledButton>
                </Popover.Target>
                <Popover.Dropdown p={0}>
                    <Sketch
                        color={seed}
                        disableAlpha
                        onChange={(c) => props.onChange(c.hex)}
                    />
                </Popover.Dropdown>
            </Popover>
        </Stack>
    );
}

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
