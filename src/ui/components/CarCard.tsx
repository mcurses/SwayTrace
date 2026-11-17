import React from 'react';
import { Card, Group, Progress, Stack, Text, Tooltip } from '@mantine/core';
import { cardActivation } from '../cardActivation';
import Pill from './Pill';

interface Props {
    name: string;
    /** 0-100, relative to the fastest car. */
    speed: number;
    /** 0-100, relative to the best-turning car. */
    grip: number;
    selected: boolean;
    /** The room rule fixes the car; this card cannot be picked. */
    disabled: boolean;
    onPick: () => void;
}

/**
 * E64.3 — one car in the garage. Click, or Enter/Space when focused, picks
 * it. Moved out of GarageSection unchanged apart from the keyboard props.
 */
export default function CarCard({ name, speed, grip, selected, disabled, onPick }: Props): React.ReactElement {
    const pick = (): void => { if (!disabled) onPick(); };
    return (
        <Tooltip label="locked by the room rule" disabled={!disabled || selected}>
            <Card
                padding="xs"
                data-testid={`car-card-${name}`}
                onClick={pick}
                aria-pressed={selected}
                {...cardActivation(`Drive ${name}`, pick, { disabled })}
                style={{
                    width: 150,
                    cursor: disabled ? 'not-allowed' : 'pointer',
                    opacity: disabled && !selected ? 0.45 : 1,
                    outline: selected ? '2px solid var(--mantine-color-blue-5)' : undefined,
                }}
            >
                <Stack gap={4}>
                    <Group justify="space-between">
                        <Text size="sm" fw={600} ff="heading">{name}</Text>
                        {selected && <Pill tone="good">driving</Pill>}
                    </Group>
                    <Text size="xs" c="dimmed">speed</Text>
                    <Progress value={speed} size="xs" />
                    <Text size="xs" c="dimmed">grip</Text>
                    <Progress value={grip} size="xs" color="teal" />
                </Stack>
            </Card>
        </Tooltip>
    );
}
