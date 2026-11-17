/**
 * E16 — React/Mantine replacement for the imperative EditorUI.
 *
 * Implements the same public API (`setActiveTool`, `updateValues`,
 * `setSaveDirty`, `setUndoState`, `updateNodeSelection`,
 * `updateMountainSelection`, `setSeamOverrideUI`, `setNodeWidthControl*`,
 * `setNodeLayerControl*`, `show`, `hide`, `destroy`) so EditorManager
 * doesn't need to change. Each public mutator updates `state` and
 * triggers a re-render of the React tree.
 *
 * Story 16.1 ships the *shell* only — the rendered UI is an empty
 * placeholder. Real panels land in 16.2 (tool palette + action bar)
 * and 16.3 (context inspector).
 */
import { browserAdvancedStorage, loadShowAdvanced, saveShowAdvanced } from './advancedSettings';
import type { PublishDialogState } from '../trackPublish';
import React from 'react';
import { createRoot, Root } from 'react-dom/client';
import { MantineProvider } from '@mantine/core';
import '@mantine/core/styles.css';
import { appTheme } from '../../ui/theme';
import {
    EditorTool,
    EditorUICallbacks,
    IEditorChrome,
    SelectedModelStats,
    SelectedMountainStats,
} from '../editorChromeTypes';
import type { ModelImportSeed } from './ModelImportModal';
import { BackgroundLayer } from '../EditorState';
import type { TrackIssue } from '../trackValidation';
import { EditorChrome } from './EditorChrome';
import type { ConfirmRequest } from '../confirmCopy';
import type { BridgeWizardInfo } from './BridgeWizardDialog';
import { computeSidebarTabAfterToolChange } from './sidebarTabPolicy';

export interface NodePanelSummary {
    selectedNodeId: string | null;
    nodes: { id: string; type?: string; widthScale?: number; layer?: number; handleIn?: unknown; handleOut?: unknown }[];
}

export interface SeamOverrideSummary {
    visible: boolean;
    kind?: 'ramp' | 'portal';
    launchZVelocity?: number;
    /** E18.2 — [0, 1], default 0.5. */
    rampLengthFraction?: number;
}

export interface NodeControlSummary {
    widthEnabled: boolean;
    widthValue: number;
    layerEnabled: boolean;
    layerValue: number;
}

export interface EditorChromeState {
    visible: boolean;
    currentTool: EditorTool;
    // Track-level fields mirrored from EditorState; defaults match the
    // pre-React EditorUI initial values so first render is identical.
    track: {
        defaultWidth: number;
        resampleN: number;
        applyAutoShrink: boolean;
        trackName: string;
    };
    saveDirty: boolean;
    canUndo: boolean;
    canRedo: boolean;
    nodeSelection: NodePanelSummary;
    nodeControls: NodeControlSummary;
    seamOverride: SeamOverrideSummary;
    mountainSelection: SelectedMountainStats | null;
    // E45.4 — sliced-model selection + import dialog state.
    modelSelection: SelectedModelStats | null;
    modelImport: { open: boolean; seed: ModelImportSeed | null };
    light: { angle: number; elevation: number; usingGlobal: boolean };
    /**
     * E21 — day cycle. `t` ∈ [0, 1) is the slider's current value.
     * `auto = true` means the auto-cycle is running and `t` mirrors
     * the running cycle (slider read-only); `auto = false` means the
     * user has dragged the slider, the slider drives `t`, and the
     * sim's auto-tick is paused.
     */
    dayCycle: { t: number; auto: boolean };
    backgroundLayers: BackgroundLayer[];
    helpOpen: boolean;
    // E32.5 — layer panel data
    layers: number[];
    bundleId: string | null;
    // E33.3 — right-sidebar tab state. `sidebarTabId` is the active
    // tab; `previousNonSpriteTab` is what we restore when the Decor
    // tool is no longer active (auto-tab-switch).
    sidebarTabId: 'inspector' | 'layers' | 'track' | 'sprites';
    previousNonSpriteTab: 'inspector' | 'layers' | 'track';
    // E63.6 — the exit question (save, discard, stay) is open.
    exitPrompt: boolean;
    // E63.3 — validateTrack's issues for the track in the editor.
    trackIssues: TrackIssue[];
    // E63.5 — unsaved work from an earlier session is waiting (null = no question).
    draftPrompt: { trackName: string; savedAt: number } | null;
    // S63.9 — the publish dialog (null = closed).
    publishDialog: PublishDialogState | null;
    // E63.7 — the open yes/no question, and the bridge wizard dialog.
    confirmRequest: ConfirmRequest | null;
    bridgeWizard: BridgeWizardInfo | null;
    // E63.8 — "Show advanced" switch (remembered in localStorage).
    showAdvanced: boolean;
}

const INITIAL_STATE: EditorChromeState = {
    visible: false,
    currentTool: 'select',
    track: {
        defaultWidth: 120,
        resampleN: 256,
        applyAutoShrink: true,
        trackName: '',
    },
    saveDirty: false,
    canUndo: false,
    canRedo: false,
    nodeSelection: { selectedNodeId: null, nodes: [] },
    nodeControls: { widthEnabled: false, widthValue: 1.0, layerEnabled: false, layerValue: 0 },
    seamOverride: { visible: false },
    mountainSelection: null,
    modelSelection: null,
    modelImport: { open: false, seed: null },
    light: { angle: 135, elevation: 0.6, usingGlobal: true },
    dayCycle: { t: 0.5, auto: true },
    backgroundLayers: [],
    helpOpen: false,
    layers: [],
    bundleId: null,
    sidebarTabId: 'inspector',
    previousNonSpriteTab: 'inspector',
    exitPrompt: false,
    trackIssues: [],
    draftPrompt: null,
    publishDialog: null,
    confirmRequest: null,
    bridgeWizard: null,
    showAdvanced: false,
};

export class EditorChromeAdapter implements IEditorChrome {
    private container: HTMLDivElement;
    private root: Root;
    private callbacks: EditorUICallbacks;
    private state: EditorChromeState = { ...INITIAL_STATE, showAdvanced: loadShowAdvanced(browserAdvancedStorage()) };
    private confirmResolver: ((yes: boolean) => void) | null = null;

    constructor(callbacks: EditorUICallbacks) {
        this.callbacks = callbacks;
        this.container = document.createElement('div');
        this.container.id = 'editor-chrome-root';
        this.container.style.position = 'fixed';
        this.container.style.inset = '0';
        // Chrome shouldn't block canvas input by default — child panels
        // re-enable pointer events on themselves.
        this.container.style.pointerEvents = 'none';
        this.container.style.zIndex = '1000';
        this.container.style.display = 'none';
        document.body.appendChild(this.container);
        this.root = createRoot(this.container);
        this.render();
    }

    private render(): void {
        this.root.render(
            // S63.10 — dark like the menu's provider (src/ui/mount.tsx). Mantine's
            // colour scheme is one attribute on <html>: a light provider here
            // turned every dialog white, the menu's too, and drew the
            // "Show advanced" label black on the dark action bar.
            <MantineProvider theme={appTheme} forceColorScheme="dark">
                <EditorChrome
                    state={this.state}
                    callbacks={this.callbacks}
                    onOpenHelp={() => this.patch({ helpOpen: true })}
                    onCloseHelp={() => this.patch({ helpOpen: false })}
                    onSidebarTabChange={(id) => this.setSidebarTab(id)}
                    onOpenModelImport={(seed) => this.patch({ modelImport: { open: true, seed } })}
                    onCloseModelImport={() => this.patch({ modelImport: { open: false, seed: null } })}
                    onConfirmAnswer={(yes) => this.answerConfirm(yes)}
                    onShowAdvancedChange={(on) => this.setShowAdvanced(on)}
                />
            </MantineProvider>
        );
    }

    /**
     * E33.3 — single entry point for tab changes. User clicks fire
     * here; the auto-tab-switch on tool change calls this too.
     * Remembers the last non-Sprites tab so we can restore it when
     * the Decor tool turns off.
     */
    public setSidebarTab(id: 'inspector' | 'layers' | 'track' | 'sprites'): void {
        const next: Partial<EditorChromeState> = { sidebarTabId: id };
        if (id !== 'sprites') next.previousNonSpriteTab = id;
        this.patch(next);
    }

    private patch(partial: Partial<EditorChromeState>): void {
        this.state = { ...this.state, ...partial };
        this.render();
    }

    // ---- Public API (mirror of EditorUI) ----

    public setActiveTool(tool: EditorTool): void {
        const tabPatch = computeSidebarTabAfterToolChange(
            this.state.currentTool,
            tool,
            this.state.sidebarTabId,
            this.state.previousNonSpriteTab,
        );
        this.patch({ currentTool: tool, ...tabPatch });
    }

    public updateValues(state: { defaultWidth: number; resampleN: number; applyAutoShrink: boolean; trackName: string }): void {
        this.patch({
            track: {
                defaultWidth: state.defaultWidth,
                resampleN: state.resampleN,
                applyAutoShrink: state.applyAutoShrink,
                trackName: state.trackName,
            },
        });
    }

    public updateMountainSelection(stats: SelectedMountainStats | null): void {
        this.patch({ mountainSelection: stats });
    }

    /** E45.4 — push sliced-model selection stats. */
    public updateModelSelection(stats: SelectedModelStats | null): void {
        this.patch({ modelSelection: stats });
    }

    // EditorManager passes the centerline node list as a structural type;
    // the React panel only reads a handful of fields per node.
    public updateNodeSelection(selectedNodeId: string | null, nodes: NodePanelSummary['nodes']): void {
        this.patch({ nodeSelection: { selectedNodeId, nodes } });
    }

    public setSaveDirty(dirty: boolean): void {
        this.patch({ saveDirty: dirty });
    }

    public setUndoState(canUndo: boolean, canRedo: boolean): void {
        this.patch({ canUndo, canRedo });
    }

    public setNodeWidthControlEnabled(enabled: boolean): void {
        this.patch({ nodeControls: { ...this.state.nodeControls, widthEnabled: enabled } });
    }

    public setNodeWidthControlValue(value: number): void {
        this.patch({ nodeControls: { ...this.state.nodeControls, widthValue: value } });
    }

    public setNodeLayerControlEnabled(enabled: boolean): void {
        this.patch({ nodeControls: { ...this.state.nodeControls, layerEnabled: enabled } });
    }

    public setNodeLayerControlValue(value: number): void {
        this.patch({ nodeControls: { ...this.state.nodeControls, layerValue: value } });
    }

    public setSeamOverrideUI(visible: boolean, kind?: 'ramp' | 'portal', launchZVelocity?: number, rampLengthFraction?: number): void {
        this.patch({ seamOverride: { visible, kind, launchZVelocity, rampLengthFraction } });
    }

    public setLight(resolved: { angle: number; elevation: number }, usingGlobal: boolean): void {
        this.patch({ light: { angle: resolved.angle, elevation: resolved.elevation, usingGlobal } });
    }

    /** E21 — push the running day-cycle state (auto-tick reading). */
    public setDayCycle(t: number, auto: boolean): void {
        this.patch({ dayCycle: { t, auto } });
    }

    public setBackgroundLayers(layers: BackgroundLayer[]): void {
        this.patch({ backgroundLayers: layers.map(l => ({ ...l })) });
    }

    public setLayers(layers: number[], bundleId: string): void {
        this.patch({ layers, bundleId });
    }

    public setExitPrompt(open: boolean): void {
        this.patch({ exitPrompt: open });
    }

    public setTrackIssues(issues: TrackIssue[]): void {
        this.patch({ trackIssues: issues });
    }

    /** E63.7 — one question at a time; a new one answers the open one with no. */
    public askConfirm(request: ConfirmRequest): Promise<boolean> {
        this.confirmResolver?.(false);
        return new Promise<boolean>((resolve) => {
            this.confirmResolver = resolve;
            this.patch({ confirmRequest: request });
        });
    }

    private setShowAdvanced(on: boolean): void {
        saveShowAdvanced(browserAdvancedStorage(), on);
        this.patch({ showAdvanced: on });
    }

    private answerConfirm(yes: boolean): void {
        const resolve = this.confirmResolver;
        this.confirmResolver = null;
        this.patch({ confirmRequest: null });
        resolve?.(yes);
    }

    public setBridgeWizard(info: BridgeWizardInfo | null): void {
        this.patch({ bridgeWizard: info });
    }

    public setDraftPrompt(info: { trackName: string; savedAt: number } | null): void {
        this.patch({ draftPrompt: info });
    }

    public setPublishDialog(state: PublishDialogState | null): void {
        this.patch({ publishDialog: state });
    }

    public show(): void {
        this.container.style.display = 'block';
        this.patch({ visible: true });
    }

    public hide(): void {
        this.container.style.display = 'none';
        this.confirmResolver?.(false);
        this.confirmResolver = null;
        this.patch({ visible: false, exitPrompt: false, draftPrompt: null, publishDialog: null, confirmRequest: null, bridgeWizard: null });
    }

    public destroy(): void {
        this.root.unmount();
        if (this.container.parentNode) this.container.parentNode.removeChild(this.container);
    }
}
