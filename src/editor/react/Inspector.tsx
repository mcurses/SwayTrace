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
    Group,
    NumberInput,
    Paper,
    Stack,
    Text,
    Title,
} from '@mantine/core';
import { EditorUICallbacks } from '../editorChromeTypes';
import { EditorChromeState } from './EditorChromeAdapter';
import { isControlShown } from './advancedSettings';
import { LabeledSlider, SketchColorPicker, toNum } from './inspectorWidgets';
import { tokens } from '../../ui/theme';

interface InspectorProps {
    state: EditorChromeState;
    callbacks: EditorUICallbacks;
    /** E45.4 — opens the model import dialog (null = fresh import). */
    onOpenModelImport?: (seed: { params: Record<string, unknown>; sourceName?: string } | null) => void;
}

export function Inspector({ state, callbacks, onOpenModelImport }: InspectorProps): React.ReactElement {
    const showMountainBrush = state.currentTool === 'mountain';
    const showMountainStats = (state.mountainSelection?.count ?? 0) > 0;
    const showModelStats = (state.modelSelection?.count ?? 0) > 0;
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
    const hasAnything = showMountainBrush || showMountainStats || showModelStats || showNodePanel;

    return (
        <Paper
            shadow="md"
            radius="md"
            p={10}
            withBorder
            style={{
                backgroundColor: tokens.panelBg,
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
                {showModelStats && (
                    <ModelStatsPanel state={state} callbacks={callbacks} onOpenModelImport={onOpenModelImport} />
                )}
                {showNodePanel && (
                    <NodePanel state={state} callbacks={callbacks} />
                )}
                {!hasAnything && (
                    <Text size="xs" c="dimmed">
                        Select a node, mountain, or model — or pick the
                        Mountain tool — to edit properties here.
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
            {state.seamOverride.visible && isControlShown('seamValues', state.showAdvanced) && <SeamOverrideRow state={state} callbacks={callbacks} />}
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


// ---- Sliced model stats (E45.4, one OR many selected) ----

function ModelStatsPanel({ state, callbacks, onOpenModelImport }: InspectorProps): React.ReactElement | null {
    const stats = state.modelSelection;
    if (!stats || stats.count === 0) return null;
    const header = stats.count === 1
        ? `Selected model${stats.sourceName ? ` (${stats.sourceName})` : ''}`
        : `${stats.count} models selected`;
    const numField = (
        label: string,
        field: 'scale' | 'yawDeg' | 'baseLayer' | 'layerGap',
        min: number,
        max: number,
        step: number,
    ) => (
        <NumberInput
            key={field}
            label={label}
            value={stats[field] ?? ''}
            min={min}
            max={max}
            step={step}
            placeholder="—"
            onChange={(val) => {
                if (val === '' || val === null || val === undefined) return;
                callbacks.onSelectedModelsEdit(field, toNum(val, 0));
            }}
            size="xs"
        />
    );
    return (
        <Stack gap={6}>
            <Title order={6} c="cyan.4">{header}</Title>
            {numField('Footprint width', 'scale', 20, 5000, 10)}
            {numField('Rotation °', 'yawDeg', -180, 180, 5)}
            {numField('Base layer', 'baseLayer', -100, 10, 1)}
            {numField('Layer gap', 'layerGap', 1, 20, 1)}
            {stats.slices && (
                <Stack gap={2}>
                    <Text size="xs" c="dimmed">Slice colors (bottom → top)</Text>
                    <Group gap={4}>
                        {stats.slices.map((sl, i) => (
                            <div key={i} style={{ width: 22 }}>
                                <SketchColorPicker
                                    label=""
                                    value={sl.fillCss}
                                    onChange={(hex) => callbacks.onSelectedModelSliceColorEdit(i, hex)}
                                />
                            </div>
                        ))}
                    </Group>
                </Stack>
            )}
            {stats.count === 1 && onOpenModelImport && (
                <Button
                    size="xs"
                    variant="default"
                    onClick={() => onOpenModelImport(
                        stats.importParams
                            ? { params: stats.importParams, sourceName: stats.sourceName ?? undefined }
                            : null,
                    )}
                    title="Re-run the slicer with these settings (pick the source file again)"
                >
                    Re-slice…
                </Button>
            )}
        </Stack>
    );
}
