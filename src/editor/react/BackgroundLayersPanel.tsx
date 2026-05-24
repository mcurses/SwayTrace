/**
 * E20.3 — editor panel for the per-track background layer stack.
 * Lives at the bottom of the Track Settings collapsible. Each entry
 * is a row with a kind toggle, per-kind editor (color picker or
 * sprite picker), layer number, alpha slider, visibility eye, reorder
 * arrows, and a delete button.
 *
 * Reorder uses ▲/▼ buttons (simpler than DnD; covers the same UX
 * intent without pulling another lib's API into the editor).
 */
import React from 'react';
import {
    ActionIcon,
    ColorInput,
    Group,
    NumberInput,
    SegmentedControl,
    Select,
    Slider,
    Stack,
    Text,
    TextInput,
    Tooltip,
} from '@mantine/core';
import {
    IconArrowDown,
    IconArrowUp,
    IconEye,
    IconEyeOff,
    IconPlus,
    IconTrash,
} from '@tabler/icons-react';
import { BackgroundLayer } from '../EditorState';
import { EditorUICallbacks } from '../editorChromeTypes';
import { PRESET_NAMES } from '../backgroundPresets';

interface BackgroundLayersPanelProps {
    layers: BackgroundLayer[];
    callbacks: EditorUICallbacks;
}

export function BackgroundLayersPanel({ layers, callbacks }: BackgroundLayersPanelProps): React.ReactElement {
    return (
        <Stack gap={6} pt={6} style={{ borderTop: '1px solid #444' }}>
            <Group justify="space-between" wrap="nowrap">
                <Text size="xs" c="yellow.4" fw={600}>Background layers ({layers.length})</Text>
                <Group gap={4} wrap="nowrap">
                    <Select
                        size="xs"
                        placeholder="Load preset…"
                        data={PRESET_NAMES.slice() as string[]}
                        value={null}
                        onChange={(v) => v && callbacks.onLoadBackgroundPreset(v)}
                        style={{ width: 120 }}
                        clearable={false}
                    />
                    <Tooltip label="Add layer">
                        <ActionIcon size="sm" variant="default" onClick={callbacks.onBackgroundLayerAdd}>
                            <IconPlus size={14} />
                        </ActionIcon>
                    </Tooltip>
                </Group>
            </Group>
            {layers.length === 0 && (
                <Text size="xs" c="dimmed">No layers. Add one or load a preset.</Text>
            )}
            {layers.map((layer, idx) => (
                <Row
                    key={layer.id}
                    layer={layer}
                    canMoveUp={idx > 0}
                    canMoveDown={idx < layers.length - 1}
                    callbacks={callbacks}
                    onMove={(delta) => callbacks.onBackgroundLayerReorder(layer.id, idx + delta)}
                />
            ))}
        </Stack>
    );
}

interface RowProps {
    layer: BackgroundLayer;
    canMoveUp: boolean;
    canMoveDown: boolean;
    callbacks: EditorUICallbacks;
    onMove: (delta: number) => void;
}

function Row({ layer, canMoveUp, canMoveDown, callbacks, onMove }: RowProps): React.ReactElement {
    const patch = (p: Partial<BackgroundLayer>) => callbacks.onBackgroundLayerUpdate(layer.id, p);
    return (
        <Stack gap={4} p={6} style={{ border: '1px solid #333', borderRadius: 4 }}>
            <Group gap={4} wrap="nowrap" justify="space-between">
                <SegmentedControl
                    size="xs"
                    value={layer.kind}
                    data={['solid', 'pattern']}
                    onChange={(v) => patch({ kind: v as BackgroundLayer['kind'] })}
                />
                <Group gap={2} wrap="nowrap">
                    <Tooltip label={layer.visible ? 'Hide' : 'Show'}>
                        <ActionIcon size="sm" variant="subtle" onClick={() => patch({ visible: !layer.visible })}>
                            {layer.visible ? <IconEye size={14} /> : <IconEyeOff size={14} />}
                        </ActionIcon>
                    </Tooltip>
                    <Tooltip label="Move up">
                        <ActionIcon size="sm" variant="subtle" disabled={!canMoveUp} onClick={() => onMove(-1)}>
                            <IconArrowUp size={14} />
                        </ActionIcon>
                    </Tooltip>
                    <Tooltip label="Move down">
                        <ActionIcon size="sm" variant="subtle" disabled={!canMoveDown} onClick={() => onMove(1)}>
                            <IconArrowDown size={14} />
                        </ActionIcon>
                    </Tooltip>
                    <Tooltip label="Delete">
                        <ActionIcon size="sm" variant="subtle" color="red" onClick={() => callbacks.onBackgroundLayerRemove(layer.id)}>
                            <IconTrash size={14} />
                        </ActionIcon>
                    </Tooltip>
                </Group>
            </Group>
            <Group gap={6} wrap="nowrap">
                <NumberInput
                    label="Layer"
                    size="xs"
                    value={layer.layer}
                    min={-100}
                    max={0}
                    step={1}
                    style={{ flex: 1 }}
                    onChange={(v) => patch({ layer: typeof v === 'number' ? v : parseInt(String(v), 10) || layer.layer })}
                />
                <Stack gap={2} style={{ flex: 1 }}>
                    <Text size="xs" c="dimmed">Alpha</Text>
                    <Slider
                        size="xs"
                        value={layer.alpha ?? 1}
                        min={0}
                        max={1}
                        step={0.05}
                        onChange={(v) => patch({ alpha: v })}
                    />
                </Stack>
            </Group>
            {layer.kind === 'solid' ? (
                <ColorInput
                    size="xs"
                    label="Color"
                    value={layer.color ?? '#000000'}
                    onChange={(v) => patch({ color: v })}
                    format="hex"
                />
            ) : (
                <>
                    <TextInput
                        size="xs"
                        label="Sprite (png / webp / jpg)"
                        value={layer.sprite ?? ''}
                        placeholder="assets/…"
                        onChange={(e) => patch({ sprite: e.currentTarget.value })}
                    />
                    <Stack gap={2}>
                        <Text size="xs" c="dimmed">Tile scale {(layer.tileScale ?? 1).toFixed(2)}</Text>
                        <Slider
                            size="xs"
                            value={layer.tileScale ?? 1}
                            min={0.25}
                            max={4}
                            step={0.25}
                            onChange={(v) => patch({ tileScale: v })}
                        />
                    </Stack>
                </>
            )}
        </Stack>
    );
}

