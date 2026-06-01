/**
 * Right-side inspector: context-sensitive panels.
 *
 * Mountain-brush settings show only while the Mountain tool is active.
 * Mountain stats / Node panel / Track settings render based on the
 * selection summary EditorManager pushes via the adapter.
 */
import React, { useEffect, useState } from 'react';
import {
    ActionIcon,
    Button,
    Checkbox,
    Collapse,
    Divider,
    Group,
    NumberInput,
    Paper,
    Popover,
    Slider,
    Stack,
    Text,
    TextInput,
    Title,
    Tooltip,
    UnstyledButton,
} from '@mantine/core';
import { IconChevronDown, IconChevronUp } from '@tabler/icons-react';
import Sketch from '@uiw/react-color-sketch';
import { EditorUICallbacks } from '../editorChromeTypes';
import { EditorChromeState } from './EditorChromeAdapter';
import { BackgroundLayersPanel } from './BackgroundLayersPanel';

/**
 * P036 — Sketch-style color picker (react-color SketchPicker look) shown
 * in a Mantine popover behind a small swatch button. `value` may be
 * empty string (no current color, e.g. "mixed" selection); in that
 * case the swatch reads as a checkerboard and the picker seeds itself
 * with a sensible fallback. `onChange` fires with the picker's hex
 * every time the user moves the saturation rectangle / hue slider /
 * types in a field — same firing model as Mantine ColorInput.
 */
function SketchColorPicker(props: {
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

interface InspectorProps {
    state: EditorChromeState;
    callbacks: EditorUICallbacks;
}

export function Inspector({ state, callbacks }: InspectorProps): React.ReactElement {
    const showMountainBrush = state.currentTool === 'mountain';
    const showMountainStats = (state.mountainSelection?.count ?? 0) > 0;
    const showNodePanel = !!state.nodeSelection.selectedNodeId;

    // Lifted here so brush settings and Deep BG config survive tool /
    // selection changes (the legacy imperative UI never re-mounted its
    // panels — state lived in the DOM nodes).
    const [mountainBrushSettings, setMountainBrushSettings] = useState<MountainBrushSettingsLocal>(MOUNTAIN_BRUSH_DEFAULTS);
    const [deepBg, setDeepBg] = useState<DeepBgLocal>(DEEP_BG_DEFAULTS);

    return (
        <Paper
            shadow="md"
            radius="md"
            p={10}
            withBorder
            style={{
                // Width pinned so contents reflow predictably; the TR
                // slot anchors us to the right edge with 16px gutter.
                // marginTop clears the ActionBar (TC slot) which can
                // extend rightward into our column on narrow viewports.
                marginTop: 54,
                width: 280,
                maxHeight: 'calc(100vh - 90px)',
                overflowY: 'auto',
                backgroundColor: 'rgba(20, 22, 28, 0.92)',
                color: '#e0e0e0',
            }}
        >
            <Stack gap="md">
                {showMountainBrush && (
                    <MountainBrushPanel
                        settings={mountainBrushSettings}
                        setSettings={setMountainBrushSettings}
                        callbacks={callbacks}
                    />
                )}
                {showMountainStats && (
                    <MountainStatsPanel state={state} callbacks={callbacks} />
                )}
                {showNodePanel && (
                    <NodePanel state={state} callbacks={callbacks} />
                )}
                <TrackSettingsPanel
                    state={state}
                    callbacks={callbacks}
                    deepBg={deepBg}
                    setDeepBg={setDeepBg}
                />
            </Stack>
        </Paper>
    );
}

// ---- Mountain brush placement settings (active when tool=mountain) ----

interface MountainBrushSettingsLocal {
    baseLayer: number;
    peakLayer: number;
    baseRadius: number;
    spacing: number;
    layerGap: number;
    // P035 — brush color gradient (applied to new mountain stamps).
    baseColor: string;
    peakColor: string;
    // P042 — peak-shrink rate [0, 1].
    steepness: number;
}

const MOUNTAIN_BRUSH_DEFAULTS: MountainBrushSettingsLocal = {
    baseLayer: 0,
    peakLayer: 10,
    baseRadius: 240,
    spacing: 280,
    layerGap: 1,
    baseColor: '#3f5e3d',
    peakColor: '#cfb7a8',
    steepness: 0.75,
};

interface MountainBrushPanelProps {
    settings: MountainBrushSettingsLocal;
    setSettings: React.Dispatch<React.SetStateAction<MountainBrushSettingsLocal>>;
    callbacks: EditorUICallbacks;
}

function MountainBrushPanel({ settings, setSettings, callbacks }: MountainBrushPanelProps): React.ReactElement {
    // Fire defaults on first mount so EditorManager picks them up. Lives
    // here (not in Inspector) so it fires only once the panel first shows,
    // matching the legacy "fire on tool switch" behaviour.
    useEffect(() => {
        callbacks.onMountainSettingsChange({ ...settings });
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    const update = <K extends keyof MountainBrushSettingsLocal>(
        key: K,
        value: MountainBrushSettingsLocal[K],
    ) => {
        const next = { ...settings, [key]: value };
        setSettings(next);
        callbacks.onMountainSettingsChange({ ...next });
    };
    return (
        <Stack gap={6}>
            <Title order={6} c="yellow.4">Mountain brush</Title>
            <NumberInput label="Base layer" value={settings.baseLayer} min={-100} max={10}
                onChange={(v) => update('baseLayer', toNum(v, settings.baseLayer))} size="xs" />
            <NumberInput label="Peak layer" value={settings.peakLayer} min={-100} max={10}
                onChange={(v) => update('peakLayer', toNum(v, settings.peakLayer))} size="xs" />
            <NumberInput label="Layer gap" value={settings.layerGap} min={1} max={20} step={1}
                onChange={(v) => update('layerGap', toNum(v, settings.layerGap))} size="xs" />
            <LabeledSlider label="Base radius" value={settings.baseRadius} min={40} max={800} step={10}
                onChange={(v) => update('baseRadius', v)} />
            <LabeledSlider label="Spacing" value={settings.spacing} min={60} max={800} step={10}
                onChange={(v) => update('spacing', v)} />
            <LabeledSlider label="Steepness" value={settings.steepness} min={0} max={1} step={0.05}
                onChange={(v) => update('steepness', v)} format={(v) => v.toFixed(2)} />
            <SketchColorPicker label="Base color" value={settings.baseColor}
                onChange={(v) => update('baseColor', v)} />
            <SketchColorPicker label="Peak color" value={settings.peakColor}
                onChange={(v) => update('peakColor', v)} />
        </Stack>
    );
}

// ---- Mountain stats (one OR many selected) ----

type MountainField = 'baseLayer' | 'peakLayer' | 'baseRadius' | 'seed' | 'layerGap' | 'steepness';

function MountainStatsPanel({ state, callbacks }: InspectorProps): React.ReactElement | null {
    const stats = state.mountainSelection;
    if (!stats || stats.count === 0) return null;
    const header = stats.count === 1 ? 'Selected mountain' : `${stats.count} mountains selected`;
    const numField = (label: string, field: MountainField, min: number, max: number, step: number) => {
        const v = stats[field];
        return (
            <NumberInput
                key={field}
                label={label}
                value={v ?? ''}
                min={min}
                max={max}
                step={step}
                placeholder="—"
                onChange={(val) => {
                    if (val === '' || val === null || val === undefined) return;
                    callbacks.onSelectedMountainsEdit(field, toNum(val, 0));
                }}
                size="xs"
            />
        );
    };
    return (
        <Stack gap={6}>
            <Title order={6} c="yellow.4">{header}</Title>
            {numField('Base layer', 'baseLayer', -100, 10, 1)}
            {numField('Peak layer', 'peakLayer', -100, 10, 1)}
            {numField('Layer gap', 'layerGap', 1, 20, 1)}
            {numField('Base radius', 'baseRadius', 20, 2000, 10)}
            {numField('Steepness', 'steepness', 0, 1, 0.05)}
            {numField('Seed', 'seed', 0, 2147483647, 1)}
            <SketchColorPicker
                label="Base color"
                value={stats.baseColor ?? ''}
                placeholder="mixed"
                onChange={(v) => callbacks.onSelectedMountainsColorEdit('baseColor', v)}
            />
            <SketchColorPicker
                label="Peak color"
                value={stats.peakColor ?? ''}
                placeholder="mixed"
                onChange={(v) => callbacks.onSelectedMountainsColorEdit('peakColor', v)}
            />
        </Stack>
    );
}

// ---- Node panel ----

function NodePanel({ state, callbacks }: InspectorProps): React.ReactElement | null {
    const { selectedNodeId, nodes } = state.nodeSelection;
    if (!selectedNodeId) return null;
    const node = nodes.find((n) => n.id === selectedNodeId);
    const typeText = node?.type === 'smooth' ? 'Smooth' : 'Corner';
    const hasHandles = !!(node?.handleIn || node?.handleOut);
    return (
        <Stack gap={6}>
            <Title order={6} c="dimmed">Node: {typeText}{hasHandles ? ' (has handles)' : ''}</Title>
            <LabeledSlider
                label="Node Width"
                value={state.nodeControls.widthValue}
                min={0.2}
                max={3.0}
                step={0.05}
                disabled={!state.nodeControls.widthEnabled}
                onChange={callbacks.onNodeWidthChange}
                format={(v) => v.toFixed(2)}
            />
            <NumberInput
                label="Node Layer"
                value={state.nodeControls.layerValue}
                min={-100}
                max={10}
                step={1}
                disabled={!state.nodeControls.layerEnabled}
                onChange={(v) => callbacks.onNodeLayerChange(toNum(v, state.nodeControls.layerValue))}
                size="xs"
            />
            {state.seamOverride.visible && <SeamOverrideRow state={state} callbacks={callbacks} />}
        </Stack>
    );
}

function SeamOverrideRow({ state, callbacks }: InspectorProps): React.ReactElement {
    // E18 retired the portal/ramp kind toggle — every layer-change
    // seam is a ramp now. Only Launch ZVel and Ramp length remain.
    const { launchZVelocity, rampLengthFraction } = state.seamOverride;
    return (
        <Stack gap={4} pt={4} style={{ borderTop: '1px solid #444' }}>
            <Text size="xs" c="yellow.4" fw={600}>Ramp seam:</Text>
            <LabeledSlider
                label="Ramp length"
                value={rampLengthFraction ?? 0.5}
                min={0}
                max={1}
                step={0.05}
                onChange={callbacks.onSeamRampLengthChange}
                format={(v) => v.toFixed(2)}
            />
            <LabeledSlider
                label="Launch ZVel"
                value={launchZVelocity ?? 0}
                min={0}
                max={2000}
                step={10}
                onChange={callbacks.onSeamLaunchVelocityChange}
            />
        </Stack>
    );
}

// ---- Track settings (collapsible) ----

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
    deepBg: DeepBgLocal;
    setDeepBg: React.Dispatch<React.SetStateAction<DeepBgLocal>>;
}

// E19.1 — Lighting controls inside Track settings. Sliders show the
// resolved value (per-track override OR global default). Slider drag
// writes to the per-track override (turning off "using global").
// "Reset to global" clears the override. "Save as global" overwrites
// the global default in localStorage and clears the per-track override
// so the track snaps to the new global.
function LightingControls({ state, callbacks }: InspectorProps): React.ReactElement {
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

function TrackSettingsPanel({ state, callbacks, deepBg, setDeepBg }: TrackSettingsPanelProps): React.ReactElement {
    const [open, setOpen] = useState(false);
    const fireDeep = (next: DeepBgLocal) => {
        setDeepBg(next);
        callbacks.onDeepBackgroundChange(
            next.enabled ? { layer: next.layer, sprite: next.sprite, depth: next.depth } : undefined,
        );
    };
    return (
        <Stack gap={6}>
            <Group justify="space-between" wrap="nowrap" style={{ cursor: 'pointer' }} onClick={() => setOpen((o) => !o)}>
                <Title order={6}>Track settings</Title>
                <Tooltip label={open ? 'Collapse' : 'Expand'}>
                    <ActionIcon size="sm" variant="subtle">
                        {open ? <IconChevronUp size={14} /> : <IconChevronDown size={14} />}
                    </ActionIcon>
                </Tooltip>
            </Group>
            <Collapse in={open}>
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
                    <NumberInput
                        label="Resample N"
                        value={state.track.resampleN}
                        min={64}
                        max={2048}
                        step={1}
                        size="xs"
                        onChange={(v) => callbacks.onResampleChange(toNum(v, state.track.resampleN))}
                    />
                    <Checkbox
                        label="Auto-Shrink"
                        checked={state.track.applyAutoShrink}
                        onChange={(e) => callbacks.onAutoShrinkToggle(e.currentTarget.checked)}
                        size="xs"
                    />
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
                    <LightingControls state={state} callbacks={callbacks} />
                    <BackgroundLayersPanel layers={state.backgroundLayers} callbacks={callbacks} />
                </Stack>
            </Collapse>
        </Stack>
    );
}

// ---- Shared bits ----

function LabeledSlider(props: {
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
function toNum(v: string | number, fallback: number): number {
    if (typeof v === 'number') return v;
    const parsed = parseFloat(v);
    return Number.isFinite(parsed) ? parsed : fallback;
}
