/**
 * Track-wide settings (track name, default width, resample N,
 * auto-shrink, deep BG, lighting, day-cycle, background layers).
 *
 * Extracted from Inspector.tsx in E33.1. Previously this lived as a
 * collapsible subsection inside Inspector — when expanded, it grew
 * the right column unboundedly and pushed the LayerPanel below it
 * off-screen. E33.3 wires this into the editor Sidebar as a peer
 * tab to Inspector / Layers; while in flight, the component is a
 * standalone React module with no inline mount in Inspector.
 */
import React, { useState } from 'react';
import {
    Button,
    Checkbox,
    Divider,
    Group,
    NumberInput,
    Stack,
    Text,
    TextInput,
    Title,
} from '@mantine/core';
import { EditorUICallbacks } from '../editorChromeTypes';
import { EditorChromeState } from './EditorChromeAdapter';
import { BackgroundLayersPanel } from './BackgroundLayersPanel';
import { LabeledSlider, toNum } from './inspectorWidgets';
import { isControlShown } from './advancedSettings';

interface DeepBgLocal {
    enabled: boolean;
    layer: number;
    sprite: string;
    depth: number;
}
const DEEP_BG_DEFAULTS: DeepBgLocal = {
    enabled: false,
    layer: 1,
    sprite: 'assets/decor/parallax/chasm.svg',
    depth: 0.3,
};

interface TrackSettingsPanelProps {
    state: EditorChromeState;
    callbacks: EditorUICallbacks;
}

// E19.1 — Lighting controls. Sliders show the resolved value (per-
// track override OR global default). Slider drag writes to the per-
// track override (turning off "using global"). "Reset to global"
// clears the override. "Save as global" overwrites the global
// default in localStorage and clears the per-track override so the
// track snaps to the new global.
function LightingControls({ state, callbacks }: TrackSettingsPanelProps): React.ReactElement {
    const { angle, elevation, usingGlobal } = state.light;
    const { t: cycleT, auto: cycleAuto } = state.dayCycle;
    // Format the slider as HH:MM so it reads like a clock instead of
    // a 0..100 number. t=0 → 00:00 (midnight), 0.5 → 12:00 (noon).
    const clock = (t: number): string => {
        const total = Math.round(t * 1440); // minutes in a day
        const h = Math.floor(total / 60) % 24;
        const m = total % 60;
        return `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}`;
    };
    return (
        <Stack gap={4} pt={4} style={{ borderTop: '1px solid #444' }}>
            <Group justify="space-between" wrap="nowrap">
                <Text size="xs" c="yellow.4" fw={600}>Lighting</Text>
                <Text size="xs" c={usingGlobal ? 'dimmed' : 'orange.4'}>
                    {usingGlobal ? 'global default' : 'per-track override'}
                </Text>
            </Group>
            <LabeledSlider
                label="Angle"
                value={angle}
                min={0}
                max={359}
                step={1}
                onChange={(v) => callbacks.onLightChange({ angle: v, elevation })}
            />
            <LabeledSlider
                label="Elevation"
                value={elevation}
                min={0.1}
                max={1}
                step={0.05}
                format={(v) => v.toFixed(2)}
                onChange={(v) => callbacks.onLightChange({ angle, elevation: v })}
            />
            <Group gap={4} wrap="nowrap">
                <Button size="compact-xs" variant="default" onClick={() => callbacks.onLightChange(undefined)} disabled={usingGlobal}>
                    Reset to global
                </Button>
                <Button size="compact-xs" variant="default" onClick={() => callbacks.onSaveLightAsGlobalDefault({ angle, elevation })}>
                    Save as global
                </Button>
            </Group>
            <Group justify="space-between" wrap="nowrap" pt={6}>
                <Text size="xs" c="yellow.4" fw={600}>Day cycle</Text>
                <Text size="xs" c={cycleAuto ? 'dimmed' : 'orange.4'}>
                    {cycleAuto ? 'auto (2-min day)' : 'paused — slider'}
                </Text>
            </Group>
            <LabeledSlider
                label="Time"
                value={cycleT}
                min={0}
                max={1}
                step={0.005}
                format={clock}
                onChange={(v) => callbacks.onTimeOfDayChange(v)}
            />
            <Button
                size="compact-xs"
                variant="default"
                onClick={() => callbacks.onTimeOfDayChange(null)}
                disabled={cycleAuto}
            >
                Resume auto
            </Button>
        </Stack>
    );
}

export function TrackSettingsPanel({ state, callbacks }: TrackSettingsPanelProps): React.ReactElement {
    // E33.1 — DeepBg local state lives inside this component (was
    // previously lifted into Inspector). Sidebar tabs are mounted
    // unconditionally so the state survives selection / tool changes.
    const [deepBg, setDeepBg] = useState<DeepBgLocal>(DEEP_BG_DEFAULTS);
    const fireDeep = (next: DeepBgLocal) => {
        setDeepBg(next);
        callbacks.onDeepBackgroundChange(
            next.enabled ? { layer: next.layer, sprite: next.sprite, depth: next.depth } : undefined,
        );
    };
    const show = (id: Parameters<typeof isControlShown>[0]): boolean => isControlShown(id, state.showAdvanced);
    return (
        <Stack gap={6}>
            <Title order={6}>Track settings</Title>
            <Stack gap={6}>
                <TextInput
                    label="Track Name"
                    size="xs"
                    value={state.track.trackName}
                    onChange={(e) => callbacks.onTrackNameChange(e.currentTarget.value)}
                />
                <LabeledSlider
                    label="Width"
                    value={state.track.defaultWidth}
                    min={50}
                    max={600}
                    step={1}
                    onChange={callbacks.onWidthChange}
                />
                {show('resampleN') && (
                <NumberInput
                    label="Resample N"
                    value={state.track.resampleN}
                    min={64}
                    max={2048}
                    step={1}
                    size="xs"
                    onChange={(v) => callbacks.onResampleChange(toNum(v, state.track.resampleN))}
                />
                )}
                {show('autoShrink') && (
                <Checkbox
                    label="Auto-Shrink"
                    checked={state.track.applyAutoShrink}
                    onChange={(e) => callbacks.onAutoShrinkToggle(e.currentTarget.checked)}
                    size="xs"
                />
                )}
                {show('deepBackground') && (<>
                <Divider />
                <Text size="xs" c="dimmed" fw={600}>Deep BG (rare)</Text>
                <Checkbox
                    label="Enabled"
                    checked={deepBg.enabled}
                    onChange={(e) => fireDeep({ ...deepBg, enabled: e.currentTarget.checked })}
                    size="xs"
                />
                <NumberInput
                    label="Layer"
                    value={deepBg.layer}
                    min={0}
                    max={5}
                    step={1}
                    size="xs"
                    disabled={!deepBg.enabled}
                    onChange={(v) => fireDeep({ ...deepBg, layer: toNum(v, deepBg.layer) })}
                />
                <TextInput
                    label="Sprite"
                    value={deepBg.sprite}
                    size="xs"
                    disabled={!deepBg.enabled}
                    onChange={(e) => fireDeep({ ...deepBg, sprite: e.currentTarget.value })}
                />
                <NumberInput
                    label="Depth (0=locked, 1=normal)"
                    value={deepBg.depth}
                    min={0}
                    max={1}
                    step={0.05}
                    size="xs"
                    disabled={!deepBg.enabled}
                    onChange={(v) => fireDeep({ ...deepBg, depth: toNum(v, deepBg.depth) })}
                />
                </>)}
                {(show('lighting') || show('dayCycle')) && <LightingControls state={state} callbacks={callbacks} />}
                {show('backgroundLayers') && <BackgroundLayersPanel layers={state.backgroundLayers} callbacks={callbacks} />}
            </Stack>
        </Stack>
    );
}
