/**
 * Right-side inspector: context-sensitive panels.
 *
 * Mountain-brush settings show only while the Mountain tool is active.
 * Mountain stats / Node panel / Track settings render based on the
 * selection summary EditorManager pushes via the adapter.
 */
import React, { useEffect, useState } from 'react';
import {
    Button,
    Checkbox,
    Divider,
    Group,
    NumberInput,
    Paper,
    Popover,
    Stack,
    Text,
    TextInput,
    Title,
    UnstyledButton,
} from '@mantine/core';
import Sketch from '@uiw/react-color-sketch';
import { EditorUICallbacks } from '../editorChromeTypes';
import { EditorChromeState } from './EditorChromeAdapter';
import { LabeledSlider, toNum } from './inspectorWidgets';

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

    // Lifted here so brush settings survive tool / selection changes
    // (the legacy imperative UI never re-mounted its panels — state
    // lived in the DOM nodes). DeepBg state moved into
    // TrackSettingsPanel in E33.1.
    const [mountainBrushSettings, setMountainBrushSettings] = useState<MountainBrushSettingsLocal>(MOUNTAIN_BRUSH_DEFAULTS);

    // E33.1 — Inspector is now selection-context only. Track Settings
    // moved to its own component (TrackSettingsPanel) and is hosted
    // separately by the editor Sidebar (E33.3). If nothing is
    // selected and no contextual tool is active, render an empty
    // placeholder so the sidebar tab still occupies a visible slot
    // rather than disappearing.
    const hasAnything = showMountainBrush || showMountainStats || showNodePanel;

    return (
        <Paper
            shadow="md"
            radius="md"
            p={10}
            withBorder
            style={{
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
                {!hasAnything && (
                    <Text size="xs" c="dimmed">
                        Select a node, mountain, or pick the Mountain tool to
                        edit its properties here.
                    </Text>
                )}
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

