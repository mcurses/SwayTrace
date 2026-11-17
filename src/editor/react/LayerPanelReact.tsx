/**
 * E32.5 — React port of LayerPanel. Manages layer visibility, lock, solo, and
 * opacity control. Ported from vanilla DOM to Mantine components.
 */

import React, { useState, useEffect } from 'react';
import { Paper, Stack, Group, Button, ActionIcon, Slider, Tooltip } from '@mantine/core';
import { layerSwatch } from '../layerPalette';
import { tokens } from '../../ui/theme';

export interface LayerVisualState {
    visible: boolean;
    locked: boolean;
    opacity: number; // 0..1, multiplies fill alpha
    soloed: boolean;
}

export const DEFAULT_LAYER_STATE: LayerVisualState = {
    visible: true,
    locked: false,
    opacity: 1,
    soloed: false,
};

/**
 * Compute the *effective* state for a layer given the raw per-layer states.
 * Solo semantics: if any layer is soloed, only soloed layers are visible.
 * Pure function — easy to unit-test without DOM.
 */
export function effectiveLayerState(
    layer: number,
    states: Map<number, LayerVisualState>,
): LayerVisualState {
    const raw = states.get(layer) ?? { ...DEFAULT_LAYER_STATE };
    const anySoloed = [...states.values()].some(s => s.soloed);
    if (anySoloed) {
        return { ...raw, visible: raw.soloed };
    }
    return raw;
}

interface LayerPanelReactProps {
    layers: number[];
    bundleId: string;
    onLayerStateChange: () => void;
}

export function LayerPanelReact({
    layers,
    bundleId,
    onLayerStateChange,
}: LayerPanelReactProps): React.ReactElement {
    const [states, setStates] = useState<Map<number, LayerVisualState>>(() => {
        return loadFromStorage(bundleId);
    });

    useEffect(() => {
        // When bundleId or layers change, load from storage and ensure every layer has a state.
        const loaded = loadFromStorage(bundleId);
        for (const L of layers) {
            if (!loaded.has(L)) loaded.set(L, { ...DEFAULT_LAYER_STATE });
        }
        setStates(loaded);
    }, [bundleId, layers]);

    const saveAndNotify = (newStates: Map<number, LayerVisualState>) => {
        saveToStorage(bundleId, newStates);
        onLayerStateChange();
    };

    const handleToggleVisible = (layer: number) => {
        const newStates = new Map(states);
        const cur = newStates.get(layer) ?? { ...DEFAULT_LAYER_STATE };
        newStates.set(layer, { ...cur, visible: !cur.visible });
        setStates(newStates);
        saveAndNotify(newStates);
    };

    const handleToggleLocked = (layer: number) => {
        const newStates = new Map(states);
        const cur = newStates.get(layer) ?? { ...DEFAULT_LAYER_STATE };
        newStates.set(layer, { ...cur, locked: !cur.locked });
        setStates(newStates);
        saveAndNotify(newStates);
    };

    const handleToggleSolo = (layer: number) => {
        const newStates = new Map(states);
        const cur = newStates.get(layer) ?? { ...DEFAULT_LAYER_STATE };
        newStates.set(layer, { ...cur, soloed: !cur.soloed });
        setStates(newStates);
        saveAndNotify(newStates);
    };

    const handleOpacityChange = (layer: number, opacity: number) => {
        const newStates = new Map(states);
        const cur = newStates.get(layer) ?? { ...DEFAULT_LAYER_STATE };
        newStates.set(layer, { ...cur, opacity });
        setStates(newStates);
        saveAndNotify(newStates);
    };

    return (
        <Paper
            shadow="md"
            radius="md"
            p={8}
            withBorder
            style={{
                backgroundColor: tokens.panelBg,
                color: '#e0e0e0',
                fontSize: '11px',
                fontFamily: 'monospace',
                minWidth: '220px',
            }}
        >
            <Stack gap={6}>
                <div style={{ fontWeight: 'bold', color: '#ffcf66', marginBottom: '6px' }}>
                    Layers
                </div>
                {layers.map(layer => {
                    const state = states.get(layer) ?? { ...DEFAULT_LAYER_STATE };
                    return (
                        <Group key={layer} gap={4} style={{ marginBottom: '4px' }}>
                            <div
                                style={{
                                    display: 'inline-block',
                                    width: '12px',
                                    height: '12px',
                                    borderRadius: '2px',
                                    backgroundColor: layerSwatch(layer),
                                }}
                            />
                            <div style={{ width: '22px' }}>L{layer}</div>
                            <Tooltip label={state.visible ? 'Hide' : 'Show'}>
                                <ActionIcon
                                    size="sm"
                                    variant="subtle"
                                    style={{
                                        backgroundColor: 'rgba(40,40,40,0.8)',
                                        border: '1px solid rgba(255,255,255,0.2)',
                                        borderRadius: '3px',
                                        color: '#e0e0e0',
                                        fontSize: '11px',
                                        padding: '2px 4px',
                                        cursor: 'pointer',
                                    }}
                                    onClick={() => handleToggleVisible(layer)}
                                >
                                    {state.visible ? '👁' : '🚫'}
                                </ActionIcon>
                            </Tooltip>
                            <Tooltip label={state.locked ? 'Unlock' : 'Lock'}>
                                <ActionIcon
                                    size="sm"
                                    variant="subtle"
                                    style={{
                                        backgroundColor: 'rgba(40,40,40,0.8)',
                                        border: '1px solid rgba(255,255,255,0.2)',
                                        borderRadius: '3px',
                                        color: '#e0e0e0',
                                        fontSize: '11px',
                                        padding: '2px 4px',
                                        cursor: 'pointer',
                                    }}
                                    onClick={() => handleToggleLocked(layer)}
                                >
                                    {state.locked ? '🔒' : '🔓'}
                                </ActionIcon>
                            </Tooltip>
                            <Tooltip label="Solo (hide other layers)">
                                <ActionIcon
                                    size="sm"
                                    variant="subtle"
                                    style={{
                                        backgroundColor: 'rgba(40,40,40,0.8)',
                                        border: '1px solid rgba(255,255,255,0.2)',
                                        borderRadius: '3px',
                                        color: state.soloed ? '#ffcf66' : '#e0e0e0',
                                        fontSize: '11px',
                                        padding: '2px 4px',
                                        cursor: 'pointer',
                                    }}
                                    onClick={() => handleToggleSolo(layer)}
                                >
                                    {state.soloed ? 'S*' : 'S'}
                                </ActionIcon>
                            </Tooltip>
                            <Slider
                                style={{ flex: 1 }}
                                min={0}
                                max={100}
                                value={Math.round(state.opacity * 100)}
                                onChange={(val) => handleOpacityChange(layer, val / 100)}
                                title="Layer fill opacity"
                                label={null}
                                size={4}
                            />
                        </Group>
                    );
                })}
            </Stack>
        </Paper>
    );
}

function storageKey(bundleId: string): string {
    return `swaytrace.editor.layerPanel.${bundleId ?? 'default'}`;
}

function loadFromStorage(bundleId: string): Map<number, LayerVisualState> {
    try {
        const raw = localStorage.getItem(storageKey(bundleId));
        if (!raw) return new Map();
        const parsed = JSON.parse(raw) as Record<string, LayerVisualState>;
        return new Map(Object.entries(parsed).map(([k, v]) => [
            Number(k),
            { ...DEFAULT_LAYER_STATE, ...v },
        ]));
    } catch {
        return new Map();
    }
}

function saveToStorage(bundleId: string, states: Map<number, LayerVisualState>): void {
    try {
        const obj: Record<string, LayerVisualState> = {};
        for (const [k, v] of states) obj[String(k)] = v;
        localStorage.setItem(storageKey(bundleId), JSON.stringify(obj));
    } catch {}
}

/**
 * Adapter that provides the interface EditorManager expects.
 * This bridges the imperative `.getEffectiveState(layer)` and `.setLayers()`
 * calls to the React component.
 */
export class LayerPanelAdapter {
    private states: Map<number, LayerVisualState> = new Map();
    private currentLayers: number[] = [];
    private bundleId: string | null = null;
    private onChange: () => void;
    private visible: boolean = true;

    constructor(onChange: () => void) {
        this.onChange = onChange;
    }

    setLayers(layers: number[], bundleId: string): void {
        this.currentLayers = [...layers].sort((a, b) => a - b);
        if (bundleId !== this.bundleId) {
            this.bundleId = bundleId;
            this.loadFromStorage();
        }
        // Ensure every visible layer has a state row.
        for (const L of this.currentLayers) {
            if (!this.states.has(L)) this.states.set(L, { ...DEFAULT_LAYER_STATE });
        }
    }

    getEffectiveState(layer: number): LayerVisualState {
        return effectiveLayerState(layer, this.states);
    }

    setVisibility(visible: boolean): void {
        this.visible = visible;
    }

    private storageKey(): string {
        return `swaytrace.editor.layerPanel.${this.bundleId ?? 'default'}`;
    }

    private loadFromStorage(): void {
        try {
            const raw = localStorage.getItem(this.storageKey());
            if (!raw) {
                this.states = new Map();
                return;
            }
            const parsed = JSON.parse(raw) as Record<string, LayerVisualState>;
            this.states = new Map(
                Object.entries(parsed).map(([k, v]) => [
                    Number(k),
                    { ...DEFAULT_LAYER_STATE, ...v },
                ]),
            );
        } catch {
            this.states = new Map();
        }
    }
}
