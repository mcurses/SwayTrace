/**
 * Root view of the editor chrome (React/Mantine). E16/S2 ships the
 * tool palette and the top action bar. Inspector panels (Track, Node,
 * Mountain, Mountain brush) land in S3. Hotkey modal in S4.
 */
import React, { useRef } from 'react';
import { ActionIcon, Button, Group, Indicator, Paper, Stack, Switch, Tooltip } from '@mantine/core';
import {
    IconArrowBackUp,
    IconArrowForwardUp,
    IconBrush,
    IconCircleDot,
    IconCube,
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
    IconDoorExit,
    IconWorldUpload,
} from '@tabler/icons-react';
import { EditorTool, EditorUICallbacks, TOOL_HOTKEYS } from '../editorChromeTypes';
import { EditorChromeState } from './EditorChromeAdapter';
import { Inspector } from './Inspector';
import { HotkeyHelpModal } from './HotkeyHelpModal';
import { PanelSlot } from '../../ui/PanelSlot';
import { Sidebar, SidebarTab } from '../../ui/Sidebar';
import { LayerPanelReact } from './LayerPanelReact';
import { SpritePaletteReact } from './SpritePaletteReact';
import { TrackSettingsPanel } from './TrackSettingsPanel';
import { ModelImportModal, ModelImportSeed } from './ModelImportModal';
import { ExitEditorDialog } from './ExitEditorDialog';
import { TrackIssuesList } from './TrackIssuesList';
import { RestoreDraftDialog } from './RestoreDraftDialog';
import { PublishDialog } from './PublishDialog';
import { ConfirmDialog } from './ConfirmDialog';
import { BridgeWizardDialog } from './BridgeWizardDialog';
import { isControlShown } from './advancedSettings';
import { tokens } from '../../ui/theme';

interface EditorChromeProps {
    state: EditorChromeState;
    callbacks: EditorUICallbacks;
    onOpenHelp: () => void;
    onCloseHelp: () => void;
    onSidebarTabChange: (id: 'inspector' | 'layers' | 'track' | 'sprites') => void;
    // E45.4 — model import dialog open/close (state lives in the adapter).
    onOpenModelImport: (seed: ModelImportSeed | null) => void;
    onCloseModelImport: () => void;
    // E63.7 — answer to the open confirm dialog (state lives in the adapter).
    onConfirmAnswer: (yes: boolean) => void;
    // E63.8 — flips the "Show advanced" switch (state lives in the adapter).
    onShowAdvancedChange: (on: boolean) => void;
}

// Clear height for the ActionBar in TC — Sidebar's `topOffset` should
// keep its content below that horizontal strip.
const SIDEBAR_TOP_OFFSET = 60;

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

    // E33.3 — right sidebar tab set. Sprites only shows when Decor is
    // the active tool (auto-tab logic in EditorChromeAdapter swaps
    // sidebarTabId on tool change). Layer panel + Sprites need bundle
    // context; skip Layers tab entirely until a track is loaded.
    const tabs: SidebarTab[] = [
        { id: 'inspector', label: 'Inspector', node: <Inspector state={props.state} callbacks={props.callbacks} onOpenModelImport={props.onOpenModelImport} /> },
    ];
    if (props.state.layers && props.state.bundleId) {
        tabs.push({
            id: 'layers',
            label: 'Layers',
            node: (
                <LayerPanelReact
                    layers={props.state.layers}
                    bundleId={props.state.bundleId}
                    onLayerStateChange={() => { /* React re-renders via state push */ }}
                />
            ),
        });
    }
    tabs.push({
        id: 'track',
        label: 'Track',
        node: <TrackSettingsPanel state={props.state} callbacks={props.callbacks} />,
    });
    if (props.state.currentTool === 'decor') {
        tabs.push({
            id: 'sprites',
            label: 'Sprites',
            node: <SpritePaletteReact onPick={props.callbacks.onSpritePick} />,
        });
    }

    return (
        <>
            <PanelSlot anchor="ML">
                <ToolPalette {...props} />
            </PanelSlot>
            <PanelSlot anchor="TC">
                <ActionBar {...props} />
                <TrackIssuesList issues={props.state.trackIssues ?? []} onMakeBridge={props.callbacks.onMakeBridge} />
            </PanelSlot>
            <Sidebar
                side="right"
                tabs={tabs}
                activeTabId={props.state.sidebarTabId}
                onTabChange={(id) => props.onSidebarTabChange(id as 'inspector' | 'layers' | 'track' | 'sprites')}
                topOffset={SIDEBAR_TOP_OFFSET}
            />
            <PanelSlot anchor="BC" passThrough>
                {/* E32.6 — host for the imperative editor toast stack.
                    toast.ts appends into this div when the slot host is
                    mounted; falls back to document.body otherwise. */}
                <div id="editor-toast-host" />
            </PanelSlot>
            <HotkeyHelpModal opened={props.state.helpOpen} onClose={props.onCloseHelp} />
            <ExitEditorDialog
                opened={props.state.exitPrompt}
                trackName={props.state.track.trackName}
                onChoice={props.callbacks.onExitChoice}
            />
            <ConfirmDialog request={props.state.confirmRequest ?? null} onAnswer={props.onConfirmAnswer} />
            <BridgeWizardDialog
                info={props.state.bridgeWizard ?? null}
                onSubmit={props.callbacks.onBridgeWizardSubmit}
                onCancel={props.callbacks.onBridgeWizardCancel}
            />
            <RestoreDraftDialog info={props.state.draftPrompt ?? null} onChoice={props.callbacks.onDraftChoice} />
            <PublishDialog
                state={props.state.publishDialog ?? null}
                onConfirm={props.callbacks.onPublishConfirm}
                onSignIn={props.callbacks.onPublishSignIn}
                onClose={props.callbacks.onPublishClose}
            />
            <ModelImportModal
                opened={props.state.modelImport.open}
                seed={props.state.modelImport.seed}
                onClose={props.onCloseModelImport}
                onPlace={props.callbacks.onModelFeaturePlace}
            />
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
                backgroundColor: tokens.panelBg,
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

export function ActionBar({ state, callbacks, onOpenHelp, onOpenModelImport, onShowAdvancedChange }: EditorChromeProps): React.ReactElement {
    const advanced = state.showAdvanced;
    const fileInputRef = useRef<HTMLInputElement | null>(null);
    return (
        <Paper
            shadow="md"
            radius="md"
            p={8}
            withBorder
            style={{
                backgroundColor: tokens.panelBg,
            }}
        >
            <Group gap={6}>
                <Button
                    size="xs"
                    variant="default"
                    leftSection={<IconDoorExit size={14} />}
                    onClick={callbacks.onExit}
                    data-testid="editor-exit"
                    title="Leave the editor (asks first when there are unsaved changes)"
                >
                    Exit
                </Button>
                <Button
                    size="xs"
                    color="green"
                    leftSection={<IconPlayerPlay size={14} />}
                    onClick={callbacks.onTest}
                    data-testid="editor-test"
                    title="Drive the track as it is now, without saving it"
                >
                    Test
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
                <Button
                    size="xs"
                    variant="default"
                    leftSection={<IconWorldUpload size={14} />}
                    onClick={callbacks.onPublish}
                    data-testid="editor-publish"
                    title="Share this track with the community (a moderator checks it first)"
                >
                    Publish
                </Button>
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
                {isControlShown('modelImport', advanced) && (
                <Button
                    size="xs"
                    variant="default"
                    leftSection={<IconCube size={14} />}
                    onClick={() => onOpenModelImport(null)}
                    title="Slice a 3D model (.glb/.gltf) into stacked layers"
                >
                    3D Model
                </Button>
                )}
                {isControlShown('rebuildFromCenterline', advanced) && (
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
                )}
                {isControlShown('rebakeLighting', advanced) && (
                <Button
                    size="xs"
                    variant="default"
                    onClick={callbacks.onRebakeLighting}
                    title="Re-bake the night point-light shadows for this track"
                >
                    Rebake lighting
                </Button>
                )}
                <Switch
                    size="xs"
                    label="Show advanced"
                    checked={advanced}
                    onChange={(e) => onShowAdvancedChange(e.currentTarget.checked)}
                    data-testid="show-advanced"
                    title="Also show the expert settings: resample, lighting, backgrounds, rebuild, 3D model"
                />
                <Tooltip label="Keyboard shortcuts">
                    <ActionIcon variant="default" size="lg" onClick={onOpenHelp} aria-label="Help">
                        <IconHelp size={16} />
                    </ActionIcon>
                </Tooltip>
            </Group>
        </Paper>
    );
}
