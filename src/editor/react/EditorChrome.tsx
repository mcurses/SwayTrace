/**
 * Root view of the editor chrome (React/Mantine). E16/S2 ships the
 * tool palette and the top action bar. Inspector panels (Track, Node,
 * Mountain, Mountain brush) land in S3. Hotkey modal in S4.
 */
import React, { useRef } from 'react';
import { ActionIcon, Button, Group, Indicator, Paper, Stack, Tooltip } from '@mantine/core';
import {
    IconArrowBackUp,
    IconArrowForwardUp,
    IconBrush,
    IconCircleDot,
    IconDownload,
    IconFlag,
    IconHammer,
    IconHelp,
    IconMountain,
    IconPencil,
    IconPhoto,
    IconPlayerPlay,
    IconPointer,
    IconUpload,
    IconDeviceFloppy,
} from '@tabler/icons-react';
import { EditorTool, EditorUICallbacks, TOOL_HOTKEYS } from '../editorChromeTypes';
import { EditorChromeState } from './EditorChromeAdapter';
import { Inspector } from './Inspector';
import { HotkeyHelpModal } from './HotkeyHelpModal';
import { PanelSlot } from '../../ui/PanelSlot';
import { LayerPanelReact } from './LayerPanelReact';
import { SpritePaletteReact } from './SpritePaletteReact';

interface EditorChromeProps {
    state: EditorChromeState;
    callbacks: EditorUICallbacks;
    onOpenHelp: () => void;
    onCloseHelp: () => void;
}

// Icon glyph per tool. Falling back to a generic IconCircleDot would be
// silent — instead, list every tool here so the compiler complains if a
// new EditorTool is added without an icon.
const TOOL_ICONS: Record<EditorTool, React.ReactNode> = {
    pen: <IconPencil size={20} stroke={1.6} />,
    select: <IconPointer size={20} stroke={1.6} />,
    finish: <IconFlag size={20} stroke={1.6} />,
    decor: <IconPhoto size={20} stroke={1.6} />,
    brush: <IconBrush size={20} stroke={1.6} />,
    mountain: <IconMountain size={20} stroke={1.6} />,
};

const TOOL_LABELS: Record<EditorTool, string> = {
    pen: 'Pen',
    select: 'Select',
    finish: 'Finish',
    decor: 'Decor',
    brush: 'Brush',
    mountain: 'Mountain',
};

const TOOL_ORDER: EditorTool[] = ['select', 'pen', 'finish', 'decor', 'brush', 'mountain'];

export function EditorChrome(props: EditorChromeProps): React.ReactElement | null {
    if (!props.state.visible) return null;
    return (
        <>
            <PanelSlot anchor="ML">
                <ToolPalette {...props} />
            </PanelSlot>
            <PanelSlot anchor="TC">
                <ActionBar {...props} />
            </PanelSlot>
            <PanelSlot anchor="TR">
                <Inspector state={props.state} callbacks={props.callbacks} />
                {props.state.layers && props.state.bundleId && (
                    <LayerPanelReact
                        layers={props.state.layers}
                        bundleId={props.state.bundleId}
                        onLayerStateChange={() => {
                            // Trigger any necessary updates when layer state changes
                        }}
                    />
                )}
            </PanelSlot>
            <PanelSlot anchor="BR">
                <SpritePaletteReact onPick={props.callbacks.onSpritePick} />
            </PanelSlot>
            <PanelSlot anchor="BC">
                {/* E32.6 — host for the imperative editor toast stack.
                    toast.ts appends into this div when the slot host is
                    mounted; falls back to document.body otherwise. */}
                <div id="editor-toast-host" />
            </PanelSlot>
            <HotkeyHelpModal opened={props.state.helpOpen} onClose={props.onCloseHelp} />
        </>
    );
}

function ToolPalette({ state, callbacks }: EditorChromeProps): React.ReactElement {
    return (
        <Paper
            shadow="md"
            radius="md"
            p={6}
            withBorder
            style={{
                backgroundColor: 'rgba(20, 22, 28, 0.92)',
            }}
        >
            <Stack gap={4}>
                {TOOL_ORDER.map((tool) => {
                    const active = state.currentTool === tool;
                    const label = `${TOOL_LABELS[tool]} (${TOOL_HOTKEYS[tool]})`;
                    return (
                        <Tooltip key={tool} label={label} position="right" withArrow>
                            <ActionIcon
                                variant={active ? 'filled' : 'subtle'}
                                color={active ? 'blue' : 'gray'}
                                size="lg"
                                aria-label={label}
                                onClick={() => callbacks.onToolChange(tool)}
                            >
                                {TOOL_ICONS[tool] ?? <IconCircleDot size={20} />}
                            </ActionIcon>
                        </Tooltip>
                    );
                })}
            </Stack>
        </Paper>
    );
}

function ActionBar({ state, callbacks, onOpenHelp }: EditorChromeProps): React.ReactElement {
    const fileInputRef = useRef<HTMLInputElement | null>(null);
    return (
        <Paper
            shadow="md"
            radius="md"
            p={8}
            withBorder
            style={{
                backgroundColor: 'rgba(20, 22, 28, 0.92)',
            }}
        >
            <Group gap={6}>
                <Button
                    size="xs"
                    color="green"
                    leftSection={<IconPlayerPlay size={14} />}
                    onClick={callbacks.onPlay}
                >
                    Play
                </Button>
                <Indicator color="orange" disabled={!state.saveDirty} processing={state.saveDirty} size={8}>
                    <Button
                        size="xs"
                        variant={state.saveDirty ? 'filled' : 'default'}
                        color={state.saveDirty ? 'orange' : 'gray'}
                        leftSection={<IconDeviceFloppy size={14} />}
                        onClick={callbacks.onSave}
                        title={state.saveDirty ? 'Unsaved changes — click to save' : 'No unsaved changes'}
                    >
                        Save
                    </Button>
                </Indicator>
                <Tooltip label="Undo (Cmd+Z)">
                    <ActionIcon
                        variant="default"
                        size="lg"
                        disabled={!state.canUndo}
                        onClick={callbacks.onUndo}
                        aria-label="Undo"
                    >
                        <IconArrowBackUp size={16} />
                    </ActionIcon>
                </Tooltip>
                <Tooltip label="Redo (Cmd+Shift+Z)">
                    <ActionIcon
                        variant="default"
                        size="lg"
                        disabled={!state.canRedo}
                        onClick={callbacks.onRedo}
                        aria-label="Redo"
                    >
                        <IconArrowForwardUp size={16} />
                    </ActionIcon>
                </Tooltip>
                <Button size="xs" variant="default" leftSection={<IconDownload size={14} />} onClick={callbacks.onExport}>
                    Export
                </Button>
                <Button
                    size="xs"
                    variant="default"
                    leftSection={<IconUpload size={14} />}
                    onClick={() => fileInputRef.current?.click()}
                >
                    Import
                </Button>
                <input
                    ref={fileInputRef}
                    type="file"
                    accept=".json"
                    style={{ display: 'none' }}
                    onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) callbacks.onImport(f);
                        // Reset so importing the same file twice still fires onChange.
                        e.target.value = '';
                    }}
                />
                <Button
                    size="xs"
                    color="red"
                    variant="outline"
                    leftSection={<IconHammer size={14} />}
                    onClick={callbacks.onRebuildFromCenterline}
                    title="Discard manual bounds & rebuild from centerline (Cmd+Z to undo)"
                >
                    Rebuild
                </Button>
                <Button
                    size="xs"
                    variant="default"
                    onClick={callbacks.onRebakeLighting}
                    title="Re-bake the night point-light shadows for this track"
                >
                    Rebake lighting
                </Button>
                <Tooltip label="Keyboard shortcuts">
                    <ActionIcon variant="default" size="lg" onClick={onOpenHelp} aria-label="Help">
                        <IconHelp size={16} />
                    </ActionIcon>
                </Tooltip>
            </Group>
        </Paper>
    );
}
