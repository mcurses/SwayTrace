import { EditorState, TrackBundle } from '../editor/EditorState';
import { EditorViewport } from '../editor/EditorViewport';
import { EditorPath } from '../editor/EditorPath';
import { BoundsGenerator } from '../editor/BoundsGenerator';
import { chunkByLayer } from '../editor/LayerChunker';
import { nodesInRect, toggleSelection } from '../editor/selection';
import { EditorHistory } from '../editor/EditorHistory';
import { layerFill, layerStroke, layerSwatch } from '../editor/layerPalette';
import { LayerPanelAdapter, DEFAULT_LAYER_STATE } from '../editor/react/LayerPanelReact';
import { readDepthAt, formatDepthReadout, layersPresentAtX } from '../editor/depthLookup';
import { TrackRegion } from '../editor/EditorState';
import { applyBridgeWizard, BridgeWizardOptions } from '../editor/bridgeWizard';
import { SpritePaletteAdapter, SpriteEntry } from '../editor/react/SpritePaletteReact';
import { computeBrushStamps, stampsToDecorations, BrushSettings } from '../editor/brushTool';
import { EditorTool, MountainSettings, IEditorChrome, IEditorChromeCtor } from '../editor/editorChromeTypes';
import { showToast } from '../editor/toast';
import { TerrainFeature } from '../editor/EditorState';
import { computeMountainBlobs, MountainBlob } from '../editor/mountainMetaball';
import { Serializer } from '../editor/Serializer';
import { Integrations } from '../editor/Integrations';
import { getGlobalLight, resolveLight, setGlobalLight } from '../editor/lightStore';
import { presetToLayers } from '../editor/backgroundPresets';
import { Dimensions } from '../utils/Utils';
import { EDITOR_GRID_SIZE, EDITOR_TO_WORLD_SCALE } from '../config/Scale';

export interface EditorManagerDeps {
    EditorState: typeof EditorState;
    EditorViewport: typeof EditorViewport;
    EditorPath: typeof EditorPath;
    BoundsGenerator: typeof BoundsGenerator;
    EditorUI: IEditorChromeCtor;
    Serializer: typeof Serializer;
    Integrations: typeof Integrations;
}

export interface EditorManagerConfig {
    rootElId: string;
    canvasSizeRef: Dimensions;
    configScale: {
        EDITOR_GRID_SIZE: number;
        EDITOR_TO_WORLD_SCALE: number;
    };
    deps: EditorManagerDeps;
    callbacks?: {
        onRequestPlay?: () => void;
        // E21 — day-cycle bridge to the runtime. Inspector slider calls
        // setTimeOfDay(t) on drag (null releases override); the per-frame
        // editor render polls getTimeOfDay() and pushes it to the React
        // chrome so the slider tracks the auto cycle.
        setTimeOfDay?: (t: number | null) => void;
        getTimeOfDay?: () => { t: number; auto: boolean };
        // E24.4 — editor "Rebake lighting" button delegates here. The
        // runtime owner (Game.ts) calls Track.bakeLighting(true) on
        // its currently-loaded Track.
        onRebakeLighting?: () => void;
    };
}

export class EditorManager {
    private config: EditorManagerConfig;
    private editorCanvas: HTMLCanvasElement | null = null;
    private editorCtx: CanvasRenderingContext2D | null = null;
    private editorState: EditorState | null = null;
    private editorViewport: EditorViewport | null = null;
    private editorPath: EditorPath | null = null;
    private boundsGenerator: BoundsGenerator | null = null;
    private editorUI: IEditorChrome | null = null;
    
    // Input state
    private currentTool: EditorTool = 'select';
    private selectedNodeId: string | null = null;
    // 8.3 — multi-selection. `selectedNodeId` is kept as the "primary"
    // (first / most-recently-clicked) for back-compat with single-select
    // UI paths; the Set is the authoritative collection for group ops.
    private selectedNodeIds: Set<string> = new Set();
    private marqueeDrag: { fromWorld: { x: number; y: number }; toWorld: { x: number; y: number }; additive: boolean } | null = null;
    private groupDragLastWorld: { x: number; y: number } | null = null;
    private selectedHandle: { nodeId: string; handle: 'in' | 'out' } | null = null;
    private isDragging: boolean = false;
    private dragStart: { x: number; y: number } | null = null;
    private isCreatingNode: boolean = false;
    // 8.4 — cursor world position + scale-anchor toggle.
    private cursorWorld: { x: number; y: number } | null = null;
    // 8.6 — undo/redo history. Initialised lazily when the first editor
    // state arrives. Snapshots are full TrackBundles via state.toBundle.
    private history: EditorHistory<TrackBundle> | null = null;
    // EditorState.updatedAt at the moment of the last successful save.
    // Drives the Save button's dirty asterisk (E14 follow-up UX cleanup).
    private lastSavedAt: number | null = null;
    // 9.1 — layer panel adapter (vis / lock / opacity / solo per layer).
    private layerPanel: LayerPanelAdapter | null = null;
    // 10.2 — sprite palette adapter + selected decoration + sprite-image cache.
    private spritePalette: SpritePaletteAdapter | null = null;
    private pickedSprite: SpriteEntry | null = null;
    private selectedDecorationId: string | null = null;
    // 15.5 — multi-mountain selection. `selectedTerrainFeatureId` is the
    // *primary* (the one the user clicked / the drag anchor); the Set
    // holds every selected mountain including the primary. Empty Set
    // ⇒ nothing selected.
    private selectedTerrainFeatureId: string | null = null;
    private selectedTerrainFeatureIds: Set<string> = new Set();
    // 15.5 — copy/paste clipboard. Stores deep clones of TerrainFeatures
    // (no live references) so Cmd+V can re-stamp them with fresh ids
    // anchored at the cursor world position.
    private mountainClipboard: TerrainFeature[] = [];
    // E15 — when a mountain drag is in progress, captures the click point's
    // offset from the *anchor* mountain center (so move doesn't snap-jump)
    // AND every selected mountain's original (x, y, baseRadius) so move/
    // scale can compute deltas without accumulating float drift across
    // the whole selection.
    private mountainDragAnchor: {
        offsetX: number; offsetY: number;
        originX: number; originY: number; originRadius: number;
        partners: Map<string, { x: number; y: number; r: number }>;
    } | null = null;
    private spriteImageCache: Map<string, HTMLImageElement> = new Map();
    // 10.3 — brush tool state.
    private brushSettings: BrushSettings = {
        spacing: 40, scaleJitter: 0.2, rotationJitter: 0.25, aboveLayer: 1, baseScale: 0.5,
    };
    private brushDragPath: { x: number; y: number }[] | null = null;
    // E15 — mountain brush state. Settings come from the chrome's
    // Mountain brush panel; drag path is captured here so mouse-up can
    // place stamps as one undo entry.
    // Defaults: base=0 (at track plane), peak=+10 (rises toward camera,
    // factor 2× under perspective parallax H=20 — dramatic peak).
    private mountainSettings: MountainSettings = {
        baseLayer: 0, peakLayer: 10, baseRadius: 240, spacing: 280, layerGap: 1,
        // P035 — defaults approximate the procedural HSL ramp so new
        // brush stamps look like legacy mountains until the user picks
        // their own gradient.
        baseColor: '#3f5e3d',  // mossy green earth
        peakColor: '#cfb7a8',  // warm pale rock
        // P042 — peak-shrink rate. 0.75 matches the legacy hardcoded
        // shrink (peak == 25% of base radius).
        steepness: 0.75,
    };
    private mountainDragPath: { x: number; y: number }[] | null = null;
    // Set by stroke handlers when the underlying game render needs to
    // refresh (terrain features only show up after a track rerender).
    private rerenderRequested: boolean = false;
    // 10.4 — 2.5D preview mode.
    private previewMode: boolean = false;
    private static readonly LAYER_LIFT_PX = 40;
    // 9.3 — cached chunker output for the current render frame. Set by
    // `drawChunkedRibbonPreview`, read by the depth HUD + cross-section.
    private lastChunkedRegions: TrackRegion[] = [];
    // P037 — metaball blob cache for the editor preview. Recomputed
    // when EditorState.updatedAt advances past `mountainBlobsBakedAt`
    // (set by every markDirty(), including terrain mutations).
    private mountainBlobsCache: Map<number, MountainBlob[]> = new Map();
    private mountainBlobsBakedAt: number = -1;
    private showDepthHUD: boolean = (() => {
        try { return localStorage.getItem('swaytrace.editor.depthHUD') !== '0'; } catch { return true; }
    })();
    // 9.4 — cross-section diagram toggle.
    private showCrossSection: boolean = (() => {
        try { return localStorage.getItem('swaytrace.editor.crossSection') === '1'; } catch { return false; }
    })();
    private showScaleAnchor: boolean = (() => {
        try { return localStorage.getItem('swaytrace.editor.scaleAnchor') !== '0'; } catch { return true; }
    })();
    private modifierKeys: { alt: boolean; shift: boolean; cmd: boolean } = { alt: false, shift: false, cmd: false };
    
    private static readonly INSERTION_THRESHOLD_PX = 45;

    constructor(config: EditorManagerConfig) {
        this.config = config;
    }

    public create(): void {
        this.createCanvas();
        this.initializeComponents();
        this.setupInput();
    }

    private createCanvas(): void {
        this.editorCanvas = document.createElement('canvas');
        this.editorCanvas.width = this.config.canvasSizeRef.width;
        this.editorCanvas.height = this.config.canvasSizeRef.height;
        this.editorCanvas.style.position = 'absolute';
        this.editorCanvas.style.top = '0';
        this.editorCanvas.style.left = '0';
        this.editorCanvas.style.display = 'none';
        this.editorCanvas.style.zIndex = '10';
        
        const rootEl = document.getElementById(this.config.rootElId);
        if (!rootEl) {
            throw new Error(`Root element with id '${this.config.rootElId}' not found`);
        }
        
        rootEl.appendChild(this.editorCanvas);
        this.editorCtx = this.editorCanvas.getContext('2d')!;
    }

    private initializeComponents(): void {
        this.editorState = new this.config.deps.EditorState();
        this.editorViewport = new this.config.deps.EditorViewport(this.editorCanvas!);
        this.editorPath = new this.config.deps.EditorPath();
        this.boundsGenerator = new this.config.deps.BoundsGenerator();
        // 9.1 — layer panel adapter (React-based).
        this.layerPanel = new LayerPanelAdapter(() => {
            // The render loop re-reads panel state every frame; the onChange
            // hook exists only for future force-redraw scenarios.
        });
        // 10.2 — sprite palette adapter (React-based).
        this.spritePalette = new SpritePaletteAdapter((entry) => {
            this.pickedSprite = entry;
            if (entry) this.activateTool('decor');
        });
        
        this.editorUI = new this.config.deps.EditorUI({
            onToolChange: (tool) => {
                this.currentTool = tool;
                // E33.3 — push the change back to the React adapter so
                // the sidebar's currentTool reflects user clicks; the
                // Sprites tab auto-promote depends on it.
                this.editorUI?.setActiveTool(tool);
            },
            onWidthChange: (width) => {
                if (this.editorState) {
                    this.editorState.defaultWidth = width;
                    this.editorState.markDirty();
                    this.commitHistory('slider-width');
                }
            },
            onResampleChange: (n) => {
                if (this.editorState) {
                    this.editorState.resampleN = n;
                    this.editorState.markDirty();
                    this.commitHistory('slider-resampleN');
                }
            },
            onAutoShrinkToggle: (enabled) => {
                if (this.editorState) {
                    this.editorState.applyAutoShrink = enabled;
                    this.editorState.markDirty();
                    this.commitHistory('toggle-autoShrink');
                }
            },
            onNodeWidthChange: (value) => {
                if (this.selectedNodeId && this.editorState) {
                    const clampedValue = Math.max(0.2, Math.min(3.0, value));
                    this.editorState.updateNode(this.selectedNodeId, { widthScale: clampedValue });
                    this.editorState.markDirty();
                    this.commitHistory('slider-nodeWidth');
                    // P041 — push the clamped value back so the controlled
                    // slider's `value` prop reflects the typed/dragged
                    // value on the next React render. Without this the
                    // slider snaps back to the previous prop (Inspector
                    // re-renders at 60Hz from the dayCycle patch tick).
                    this.editorUI?.setNodeWidthControlValue(clampedValue);
                }
            },
            onNodeLayerChange: (value) => {
                if (this.selectedNodeId && this.editorState) {
                    // Negative layers are allowed (background / distant scenery
                    // per E15 parallax semantics). Clamped to [-5, 5] for sanity.
                    const clamped = Math.max(-100, Math.min(10, Math.round(value)));
                    this.editorState.setNodeLayer(this.selectedNodeId, clamped);
                    this.refreshSeamOverrideUI();
                    this.commitHistory('relayer');
                    // P041 — same controlled-input fix as above.
                    this.editorUI?.setNodeLayerControlValue(clamped);
                }
            },
            onSeamLaunchVelocityChange: (value) => {
                if (this.selectedNodeId && this.editorState) {
                    this.editorState.setSeamOverride(this.selectedNodeId, { launchZVelocity: value });
                    this.commitHistory('seam-launch');
                }
            },
            onSeamRampLengthChange: (value) => {
                if (this.selectedNodeId && this.editorState) {
                    this.editorState.setSeamOverride(this.selectedNodeId, { rampLengthFraction: value });
                    this.commitHistory('seam-ramp-length');
                    this.refreshSeamOverrideUI();
                    // Chunker re-runs on next Play → applyExtraRegions
                    // re-reads the override and rebuilds the polygon.
                }
            },
            onDeepBackgroundChange: (config) => {
                if (this.editorState) {
                    this.editorState.deepBackground = config;
                    this.editorState.markDirty();
                    this.commitHistory('deep-bg');
                }
            },
            onTrackNameChange: (name) => {
                if (this.editorState) {
                    this.editorState.setTrackName(name);
                    // P041 — push back so the controlled TextInput's
                    // `value` prop reflects the typed (and trimmed)
                    // name. Inspector re-renders at 60Hz via the
                    // dayCycle patch; without this the input would
                    // snap back to the previous trackName each frame.
                    this.editorUI?.updateValues(this.editorState);
                }
            },
            onPlay: () => {
                this.config.callbacks?.onRequestPlay?.();
            },
            onSave: () => this.saveCurrent(),
            onExport: () => this.exportCurrent(),
            onImport: (file) => this.importFile(file),
            onRebuildFromCenterline: () => this.rebuildFromCenterline(),
            onRebakeLighting: () => this.config.callbacks?.onRebakeLighting?.(),
            onUndo: () => this.restoreFromHistory(this.history?.undo() ?? null),
            onRedo: () => this.restoreFromHistory(this.history?.redo() ?? null),
            onMountainSettingsChange: (s) => { this.mountainSettings = { ...s }; },
            onSelectedMountainsEdit: (field, value) => this.applySelectedMountainsEdit(field, value),
            onSelectedMountainsColorEdit: (field, value) => this.applySelectedMountainsColorEdit(field, value),
            onLightChange: (light) => {
                if (!this.editorState) return;
                this.editorState.light = light ? { ...light } : undefined;
                this.editorState.markDirty();
                this.commitHistory('light');
                this.refreshLightUI();
            },
            onSaveLightAsGlobalDefault: (light) => {
                setGlobalLight({ ...light });
                if (this.editorState) {
                    this.editorState.light = undefined; // now matches global
                    this.editorState.markDirty();
                    this.commitHistory('light-global');
                }
                this.refreshLightUI();
            },
            onTimeOfDayChange: (t) => {
                this.config.callbacks?.setTimeOfDay?.(t);
            },
            onBackgroundLayerAdd: () => {
                if (!this.editorState) return;
                const id = `bg_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
                this.editorState.addBackgroundLayer({
                    id, layer: -10, kind: 'solid', color: '#000000', alpha: 1, visible: true,
                });
                this.commitHistory('bg-layer-add');
                this.refreshBackgroundLayersUI();
            },
            onBackgroundLayerUpdate: (id, patch) => {
                if (!this.editorState) return;
                this.editorState.updateBackgroundLayer(id, patch);
                this.commitHistory('bg-layer-update');
                this.refreshBackgroundLayersUI();
            },
            onBackgroundLayerRemove: (id) => {
                if (!this.editorState) return;
                this.editorState.removeBackgroundLayer(id);
                this.commitHistory('bg-layer-remove');
                this.refreshBackgroundLayersUI();
            },
            onBackgroundLayerReorder: (id, toIndex) => {
                if (!this.editorState) return;
                this.editorState.reorderBackgroundLayer(id, toIndex);
                this.commitHistory('bg-layer-reorder');
                this.refreshBackgroundLayersUI();
            },
            onLoadBackgroundPreset: (name) => {
                if (!this.editorState) return;
                const layers = presetToLayers(name);
                if (layers.length === 0) return;
                this.editorState.backgroundLayers = layers;
                this.editorState.markDirty();
                this.commitHistory('bg-load-preset');
                this.refreshBackgroundLayersUI();
                showToast(`Loaded ${name} preset (${layers.length} layers)`, 'success', 1500);
            },
            onSpritePick: (entry) => {
                this.pickedSprite = entry;
                if (this.spritePalette) {
                    this.spritePalette.setPicked(entry);
                }
                if (entry) this.activateTool('decor');
            },
        });
    }

    // 15.5 — write `field=value` to every selected mountain (single or
    // bulk), then commit one history entry tagged with the field name.
    // P035 — Color gradient edit on selected mountains. Mirrors
    // applySelectedMountainsEdit but for the optional hex-string color
    // fields; commits one history entry per edit.
    private applySelectedMountainsColorEdit(
        field: 'baseColor' | 'peakColor',
        value: string,
    ): void {
        if (!this.editorState || this.selectedTerrainFeatureIds.size === 0) return;
        let changed = 0;
        for (const id of this.selectedTerrainFeatureIds) {
            const f = this.editorState.terrainFeatures.find(t => t.id === id);
            if (!f) continue;
            if (f[field] === value) continue;
            f[field] = value;
            changed++;
        }
        if (changed === 0) return;
        this.editorState.markDirty();
        this.commitHistory(`edit-mountain-${field}`);
        this.rerenderRequested = true;
        this.updateMountainEditUI();
    }

    // Re-renders track layers since base/peak/radius affect rendering.
    private applySelectedMountainsEdit(
        field: 'baseLayer' | 'peakLayer' | 'baseRadius' | 'seed' | 'layerGap' | 'steepness',
        value: number,
    ): void {
        if (!this.editorState || this.selectedTerrainFeatureIds.size === 0) return;
        let changed = 0;
        for (const id of this.selectedTerrainFeatureIds) {
            const f = this.editorState.terrainFeatures.find(t => t.id === id);
            if (!f) continue;
            if (field === 'layerGap') {
                if ((f.layerGap ?? 1) === value) continue;
                f.layerGap = value;
            } else if (field === 'steepness') {
                const clamped = Math.max(0, Math.min(1, value));
                if ((f.steepness ?? 0.75) === clamped) continue;
                f.steepness = clamped;
            } else {
                if (f[field] === value) continue;
                f[field] = value;
            }
            changed++;
        }
        if (changed === 0) return;
        this.editorState.markDirty();
        this.commitHistory(`edit-mountain-${field}`);
        this.rerenderRequested = true;
        this.updateMountainEditUI();
    }

    // 15.5 — push the current mountain selection into the EditorUI panel.
    // Walks the selected mountains and reports per-field aggregate value
    // (or `null` when values differ across the selection).
    private updateMountainEditUI(): void {
        if (!this.editorUI) return;
        if (!this.editorState || this.selectedTerrainFeatureIds.size === 0) {
            this.editorUI.updateMountainSelection(null);
            return;
        }
        const selected = this.editorState.terrainFeatures.filter(f => this.selectedTerrainFeatureIds.has(f.id));
        if (selected.length === 0) {
            this.editorUI.updateMountainSelection(null);
            return;
        }
        const agree = <K extends 'baseLayer' | 'peakLayer' | 'baseRadius' | 'seed'>(key: K): number | null => {
            const v = selected[0][key];
            return selected.every(f => f[key] === v) ? v : null;
        };
        const agreeGap = (): number | null => {
            const v = selected[0].layerGap ?? 1;
            return selected.every(f => (f.layerGap ?? 1) === v) ? v : null;
        };
        // P035 — aggregate per-mountain color; null = mixed across selection.
        const agreeColor = (key: 'baseColor' | 'peakColor'): string | null => {
            const v = selected[0][key];
            if (v === undefined) return null;
            return selected.every(f => f[key] === v) ? v : null;
        };
        // P042 — aggregate steepness; default 0.75 if unset on individual features.
        const agreeSteepness = (): number | null => {
            const v = selected[0].steepness ?? 0.75;
            return selected.every(f => (f.steepness ?? 0.75) === v) ? v : null;
        };
        this.editorUI.updateMountainSelection({
            count: selected.length,
            baseLayer: agree('baseLayer'),
            peakLayer: agree('peakLayer'),
            baseRadius: agree('baseRadius'),
            seed: agree('seed'),
            layerGap: agreeGap(),
            baseColor: agreeColor('baseColor'),
            peakColor: agreeColor('peakColor'),
            steepness: agreeSteepness(),
        });
    }

    private setupInput(): void {
        if (!this.editorCanvas) return;
        
        this.editorCanvas.addEventListener('mousedown', (e) => this.handleMouseDown(e));
        this.editorCanvas.addEventListener('mousemove', (e) => this.handleMouseMove(e));
        this.editorCanvas.addEventListener('mouseup', (e) => this.handleMouseUp(e));
        this.editorCanvas.addEventListener('dblclick', (e) => this.handleDoubleClick(e));
        
        // Track modifier keys
        document.addEventListener('keydown', (e) => {
            this.modifierKeys.alt = e.altKey;
            this.modifierKeys.shift = e.shiftKey;
            this.modifierKeys.cmd = e.metaKey || e.ctrlKey;

            // 15.5 — copy/paste mountains. Runs BEFORE the V-tool hotkey
            // so Cmd+V never accidentally switches to Select. Disabled
            // while a text input is focused so native clipboard works in
            // form fields (e.g. the mountain stats panel inputs).
            if ((e.metaKey || e.ctrlKey) && (e.key === 'c' || e.key === 'C')
                && this.isVisible() && !this.isTextInputFocused()
                && this.selectedTerrainFeatureIds.size > 0 && this.editorState
            ) {
                this.mountainClipboard = this.editorState.terrainFeatures
                    .filter(f => this.selectedTerrainFeatureIds.has(f.id))
                    .map(f => ({ ...f }));
                showToast(
                    this.mountainClipboard.length === 1
                        ? 'Copied 1 mountain'
                        : `Copied ${this.mountainClipboard.length} mountains`,
                    'info', 1000,
                );
                e.preventDefault();
                return;
            }
            if ((e.metaKey || e.ctrlKey) && (e.key === 'v' || e.key === 'V')
                && this.isVisible() && !this.isTextInputFocused()
                && this.mountainClipboard.length > 0 && this.editorState
            ) {
                // Anchor paste at cursor world if available; otherwise
                // offset by a small fixed amount so the pasted set
                // doesn't sit on top of the original.
                let dx = 60, dy = 60;
                const cx = this.mountainClipboard.reduce((s, f) => s + f.x, 0) / this.mountainClipboard.length;
                const cy = this.mountainClipboard.reduce((s, f) => s + f.y, 0) / this.mountainClipboard.length;
                if (this.cursorWorld) {
                    dx = this.cursorWorld.x - cx;
                    dy = this.cursorWorld.y - cy;
                }
                const now = Date.now();
                const pasted: TerrainFeature[] = this.mountainClipboard.map((f, i) => ({
                    ...f,
                    id: `mtn_${now}_${i}_${Math.random().toString(36).slice(2, 7)}`,
                    x: f.x + dx,
                    y: f.y + dy,
                }));
                for (const f of pasted) this.editorState.addTerrainFeature(f);
                this.selectedTerrainFeatureIds = new Set(pasted.map(f => f.id));
                this.selectedTerrainFeatureId = pasted[0].id;
                this.editorState.markDirty();
                this.commitHistory('paste-mountain');
                this.rerenderRequested = true;
                this.updateMountainEditUI();
                showToast(
                    pasted.length === 1
                        ? 'Pasted 1 mountain (Cmd+Z to undo)'
                        : `Pasted ${pasted.length} mountains (Cmd+Z to undo)`,
                    'success', 1500,
                );
                e.preventDefault();
                return;
            }

            // 10.2 — selected decoration: Delete removes it. (Skip while a
            // text input is focused so Backspace edits the input instead.)
            if ((e.key === 'Delete' || e.key === 'Backspace') && this.isVisible() && !this.isTextInputFocused() && this.selectedDecorationId && this.editorState) {
                this.editorState.removeDecoration(this.selectedDecorationId);
                this.selectedDecorationId = null;
                this.editorState.markDirty();
                this.commitHistory('delete-decor');
                e.preventDefault();
                return;
            }
            // E15/15.5 — selected mountains: Delete removes all of them.
            if ((e.key === 'Delete' || e.key === 'Backspace') && this.isVisible() && !this.isTextInputFocused() && this.selectedTerrainFeatureIds.size > 0 && this.editorState) {
                const ids = [...this.selectedTerrainFeatureIds];
                if (ids.length > 5 && !window.confirm(`Delete ${ids.length} mountains?\n\nCan be undone with Cmd+Z.`)) {
                    e.preventDefault();
                    return;
                }
                for (const id of ids) this.editorState.removeTerrainFeature(id);
                this.selectedTerrainFeatureId = null;
                this.selectedTerrainFeatureIds = new Set();
                this.editorState.markDirty();
                this.commitHistory('delete-mountain');
                this.rerenderRequested = true;
                this.updateMountainEditUI();
                showToast(
                    ids.length === 1 ? 'Mountain deleted (Cmd+Z to undo)' : `Deleted ${ids.length} mountains (Cmd+Z to undo)`,
                    'info', 1500,
                );
                e.preventDefault();
                return;
            }
            // Handle node deletion (single OR multi). Skip while a text
            // input is focused so Backspace edits the input.
            if ((e.key === 'Delete' || e.key === 'Backspace') && this.isVisible() && !this.isTextInputFocused()) {
                if (this.editorPath && this.editorState && this.editorUI) {
                    const targets = this.selectedNodeIds.size > 0
                        ? [...this.selectedNodeIds]
                        : (this.selectedNodeId ? [this.selectedNodeId] : []);
                    if (targets.length > 0) {
                        if (targets.length > 5 && !window.confirm(`Delete ${targets.length} nodes?\n\nCan be undone with Cmd+Z.`)) {
                            e.preventDefault();
                            return;
                        }
                        for (const id of targets) {
                            this.editorPath.removeNode(id);
                            this.editorState.removeNode(id);
                        }
                        this.selectedNodeId = null;
                        this.selectedNodeIds = new Set();
                        this.selectedHandle = null;
                        this.editorState.markDirty();
                        this.editorUI.updateNodeSelection(null, this.editorState.centerPath);
                        this.refreshSeamOverrideUI();
                        this.commitHistory('delete');
                        if (targets.length > 1) {
                            showToast(`Deleted ${targets.length} nodes (Cmd+Z to undo)`, 'info');
                        }
                        e.preventDefault();
                    }
                }
            }

            // 8.1 — F to fit-all, 1 to reset to 1:1 centered.
            // 8.2 — V/P/L/D tool hotkeys, Esc returns to select + clears selection.
            // (Cmd+A / Cmd+Z lives in this block too, so we can't blanket-skip
            // on cmd here — bare-letter hotkeys check `!e.metaKey && !e.ctrlKey`
            // individually so Cmd+V doesn't fall through to V→select etc.)
            if (this.isVisible() && !this.isTextInputFocused()) {
                const noCmd = !(e.metaKey || e.ctrlKey);
                if ((e.key === 'f' || e.key === 'F') && noCmd) {
                    this.fitViewToContent();
                    e.preventDefault();
                } else if (e.key === '1' && noCmd) {
                    if (this.editorViewport && this.editorState) {
                        this.editorViewport.reset(this.editorState.mapSize);
                    }
                    e.preventDefault();
                } else if ((e.key === 'v' || e.key === 'V') && noCmd) {
                    this.activateTool('select');
                    e.preventDefault();
                } else if ((e.key === 'p' || e.key === 'P') && noCmd) {
                    this.activateTool('pen');
                    e.preventDefault();
                } else if ((e.key === 'l' || e.key === 'L') && noCmd) {
                    this.activateTool('finish');
                    e.preventDefault();
                } else if ((e.key === 'd' || e.key === 'D') && noCmd) {
                    this.activateTool('decor');
                    if (!this.pickedSprite) {
                        this.spritePalette?.setVisibility(true);
                        showToast('Decor tool — pick a sprite from the palette, then click to place', 'info');
                    }
                    e.preventDefault();
                } else if ((e.key === 'r' || e.key === 'R') && noCmd) {
                    this.activateTool('brush');
                    e.preventDefault();
                } else if ((e.key === 'm' || e.key === 'M') && noCmd) {
                    this.activateTool('mountain');
                    e.preventDefault();
                } else if (e.key === 'Escape') {
                    this.activateTool('select');
                    this.selectedNodeId = null;
                    this.selectedNodeIds = new Set();
                    this.selectedHandle = null;
                    this.selectedDecorationId = null;
                    this.selectedTerrainFeatureId = null;
                    this.selectedTerrainFeatureIds = new Set();
                    this.editorUI?.updateNodeSelection(null, this.editorState?.centerPath ?? []);
                    this.refreshSeamOverrideUI();
                    this.updateMountainEditUI();
                    e.preventDefault();
                } else if (e.key === '?' && noCmd) {
                    this.showScaleAnchor = !this.showScaleAnchor;
                    try { localStorage.setItem('swaytrace.editor.scaleAnchor', this.showScaleAnchor ? '1' : '0'); } catch {}
                    e.preventDefault();
                } else if ((e.key === 'h' || e.key === 'H') && noCmd) {
                    this.showDepthHUD = !this.showDepthHUD;
                    try { localStorage.setItem('swaytrace.editor.depthHUD', this.showDepthHUD ? '1' : '0'); } catch {}
                    e.preventDefault();
                } else if ((e.key === 'x' || e.key === 'X') && noCmd) {
                    this.showCrossSection = !this.showCrossSection;
                    try { localStorage.setItem('swaytrace.editor.crossSection', this.showCrossSection ? '1' : '0'); } catch {}
                    e.preventDefault();
                } else if ((e.key === 'b' || e.key === 'B') && noCmd) {
                    this.openBridgeWizard();
                    e.preventDefault();
                } else if (e.key === 'Tab') {
                    this.previewMode = !this.previewMode;
                    e.preventDefault();
                } else if ((e.key === '[' || e.key === ']') && this.editorState) {
                    // 10.2 — selected decoration: [/] adjusts its aboveLayer.
                    if (this.selectedDecorationId) {
                        const d = this.editorState.decorations.find(x => x.id === this.selectedDecorationId);
                        if (d) {
                            d.aboveLayer = Math.max(-100, Math.min(10, (d.aboveLayer ?? 1) + (e.key === ']' ? 1 : -1)));
                            this.editorState.markDirty();
                            this.commitHistory('decor-layer');
                            showToast(`Decoration aboveLayer: ${d.aboveLayer}`, 'info', 1200);
                        }
                        e.preventDefault();
                        return;
                    }
                    const targets = this.selectedNodeIds.size > 0
                        ? [...this.selectedNodeIds]
                        : (this.selectedNodeId ? [this.selectedNodeId] : []);
                    if (targets.length > 0) {
                        const layersAfter = new Set<number>();
                        for (const id of targets) {
                            const node = this.editorState.centerPath.find(n => n.id === id);
                            if (!node) continue;
                            const cur = node.layer ?? 0;
                            const next = Math.max(-100, Math.min(10, cur + (e.key === ']' ? 1 : -1)));
                            this.editorState.setNodeLayer(id, next);
                            layersAfter.add(next);
                        }
                        this.editorUI?.updateNodeSelection(this.selectedNodeId, this.editorState.centerPath);
                        this.refreshSeamOverrideUI();
                        this.commitHistory('relayer');
                        const layerLabel = layersAfter.size === 1 ? `${[...layersAfter][0]}` : `${Math.min(...layersAfter)}–${Math.max(...layersAfter)}`;
                        showToast(`Layer: ${layerLabel} (${targets.length} node${targets.length === 1 ? '' : 's'})`, 'info', 1200);
                    }
                    e.preventDefault();
                } else if (this.modifierKeys.cmd && (e.key === 'a' || e.key === 'A') && this.editorState) {
                    this.selectedNodeIds = new Set(this.editorState.centerPath.map(n => n.id));
                    this.selectedNodeId = this.editorState.centerPath[0]?.id ?? null;
                    this.editorUI?.updateNodeSelection(this.selectedNodeId, this.editorState.centerPath);
                    this.updateNodeWidthControl();
                    showToast(`Selected ${this.selectedNodeIds.size} node${this.selectedNodeIds.size === 1 ? '' : 's'}`, 'info', 1500);
                    e.preventDefault();
                } else if (this.modifierKeys.cmd && (e.key === 'z' || e.key === 'Z')) {
                    if (e.shiftKey) {
                        this.restoreFromHistory(this.history?.redo() ?? null);
                    } else {
                        this.restoreFromHistory(this.history?.undo() ?? null);
                    }
                    e.preventDefault();
                }
            }
        });
        
        document.addEventListener('keyup', (e) => {
            this.modifierKeys.alt = e.altKey;
            this.modifierKeys.shift = e.shiftKey;
            this.modifierKeys.cmd = e.metaKey || e.ctrlKey;
        });
    }

    private handleMouseDown(e: MouseEvent): void {
        if (!this.editorViewport || !this.editorState || !this.editorPath) return;
        // 10.4 — preview mode disables editing input.
        if (this.previewMode) return;

        if (e.button === 1 || (e.button === 0 && this.modifierKeys.cmd)) {
            return;
        }
        
        const rect = this.editorCanvas!.getBoundingClientRect();
        const screenX = e.clientX - rect.left;
        const screenY = e.clientY - rect.top;
        const world = this.editorViewport.screenToWorld(screenX, screenY);
        
        this.dragStart = { x: world.x, y: world.y };
        
        switch (this.currentTool) {
            case 'pen':
                this.handlePenToolDown(world.x, world.y);
                this.commitHistory('pen');
                break;
            case 'select':
                this.handleSelectToolDown(world.x, world.y);
                break;
            case 'finish':
                this.handleFinishTool(world.x, world.y);
                this.commitHistory('set-finish');
                break;
            case 'decor':
                this.handleDecorTool(world.x, world.y);
                this.commitHistory('add-decor');
                break;
            case 'brush':
                this.brushDragPath = [{ x: world.x, y: world.y }];
                this.isDragging = true;
                break;
            case 'mountain':
                this.mountainDragPath = [{ x: world.x, y: world.y }];
                this.isDragging = true;
                break;
        }
    }

    /** 9.1 — distinct layers in use on the current centerline, with 0 always included. */
    private usedLayers(): number[] {
        if (!this.editorState) return [0];
        const set = new Set<number>([0]);
        for (const n of this.editorState.centerPath) set.add(n.layer ?? 0);
        return [...set].sort((a, b) => a - b);
    }

    private syncLayerPanel(): void {
        if (!this.layerPanel || !this.editorState) return;
        this.layerPanel.setLayers(this.usedLayers(), this.editorState.trackId);
        // Also update the React component
        if (this.editorUI) {
            this.editorUI.setLayers(this.usedLayers(), this.editorState.trackId);
        }
    }

    private openBridgeWizard(): void {
        if (!this.editorState) return;
        const selected = this.selectedNodeIds.size > 0
            ? this.selectedNodeIds
            : (this.selectedNodeId ? new Set([this.selectedNodeId]) : new Set<string>());
        if (selected.size < 2) {
            showToast('Bridge wizard: select 2+ nodes first (drag a marquee, or Cmd+A).', 'warn');
            return;
        }
        // Modal already open? Guard.
        if (document.getElementById('editor-bridge-wizard')) return;

        const usedLayers = this.usedLayers();
        const defaultTarget = (Math.max(...usedLayers) || 0) + 1;

        const overlay = document.createElement('div');
        overlay.id = 'editor-bridge-wizard';
        overlay.style.cssText = [
            'position: fixed', 'top: 0', 'left: 0', 'right: 0', 'bottom: 0',
            'background: rgba(0,0,0,0.4)',
            'display: flex', 'align-items: center', 'justify-content: center',
            'z-index: 2000',
        ].join(';');

        const modal = document.createElement('div');
        modal.style.cssText = [
            'background: rgba(28,28,28,0.98)',
            'border: 1px solid rgba(255,255,255,0.2)',
            'border-radius: 8px', 'padding: 16px', 'min-width: 280px',
            'color: #e0e0e0', 'font-family: monospace', 'font-size: 12px',
        ].join(';');

        modal.innerHTML = `
            <h3 style="margin: 0 0 12px 0; color: #ffcf66;">Bridge Wizard (${selected.size} nodes)</h3>
            <label style="display:block;margin-bottom:8px;">Target layer
                <input id="bw-layer" type="number" min="1" max="5" value="${defaultTarget}" style="margin-left:8px;width:60px;">
            </label>
            <label style="display:block;margin-bottom:8px;">Kind
                <select id="bw-kind" style="margin-left:8px;">
                    <option value="portal">portal</option>
                    <option value="ramp">ramp (launches car)</option>
                </select>
            </label>
            <label style="display:block;margin-bottom:8px;">Launch Z velocity
                <input id="bw-launch" type="number" min="0" max="2000" value="0" step="50" style="margin-left:8px;width:80px;">
            </label>
            <label style="display:block;margin-bottom:12px;">
                <input id="bw-rails" type="checkbox"> Add side rails
            </label>
            <div style="display:flex;justify-content:flex-end;gap:8px;">
                <button id="bw-cancel" style="padding:4px 12px;">Cancel</button>
                <button id="bw-ok" style="padding:4px 12px;background:#3478f6;color:white;border:none;border-radius:3px;">Build bridge</button>
            </div>
        `;
        overlay.appendChild(modal);
        document.body.appendChild(overlay);

        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') { e.preventDefault(); close(); }
            else if (e.key === 'Enter' && (e.target as HTMLElement)?.tagName !== 'BUTTON') {
                e.preventDefault();
                confirm();
            }
        };
        const close = () => {
            overlay.remove();
            document.removeEventListener('keydown', onKey, true);
        };
        const confirm = () => {
            const targetLayer = parseInt((document.getElementById('bw-layer') as HTMLInputElement).value, 10);
            const kind = (document.getElementById('bw-kind') as HTMLSelectElement).value as 'portal' | 'ramp';
            const launchZVelocity = parseFloat((document.getElementById('bw-launch') as HTMLInputElement).value);
            const addRails = (document.getElementById('bw-rails') as HTMLInputElement).checked;
            const opts: BridgeWizardOptions = { targetLayer, kind, launchZVelocity, addRails };
            applyBridgeWizard(this.editorState!, selected, opts);
            this.commitHistory('bridge-wizard');
            this.editorUI?.updateNodeSelection(this.selectedNodeId, this.editorState!.centerPath);
            this.refreshSeamOverrideUI();
            close();
            showToast(`Bridge built (${selected.size} nodes → layer ${targetLayer}${addRails ? ', rails' : ''})`, 'success');
        };
        document.getElementById('bw-cancel')!.addEventListener('click', close);
        document.getElementById('bw-ok')!.addEventListener('click', confirm);
        // Click outside the modal closes; Escape closes; Enter confirms.
        overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); });
        document.addEventListener('keydown', onKey, true);
        // Focus the first input so Enter / Escape route to the modal.
        window.setTimeout(() => (document.getElementById('bw-layer') as HTMLInputElement | null)?.focus(), 0);
    }

    /** True if a drawn stroke needs the host (Game) to rerender chunks/layer canvases. */
    public consumeRerenderRequest(): boolean {
        const r = this.rerenderRequested;
        this.rerenderRequested = false;
        return r;
    }

    private mountainsFromPath(path: { x: number; y: number }[]): TerrainFeature[] {
        if (path.length === 0) return [];
        const s = this.mountainSettings;
        if (s.baseRadius <= 0 || s.spacing <= 0) return [];
        const peak = Math.max(s.baseLayer, s.peakLayer);
        const base = Math.min(s.baseLayer, s.peakLayer);
        // Walk arc length, emit one mountain per `spacing` world units.
        const points: { x: number; y: number }[] = [path[0]];
        let acc = 0;
        for (let i = 1; i < path.length; i++) {
            const dx = path[i].x - path[i - 1].x;
            const dy = path[i].y - path[i - 1].y;
            const seg = Math.hypot(dx, dy);
            if (seg === 0) continue;
            let remaining = seg;
            const ux = dx / seg, uy = dy / seg;
            let from = path[i - 1];
            while (acc + remaining >= s.spacing) {
                const need = s.spacing - acc;
                const px = from.x + ux * need;
                const py = from.y + uy * need;
                points.push({ x: px, y: py });
                from = { x: px, y: py };
                remaining -= need;
                acc = 0;
            }
            acc += remaining;
        }
        const now = Date.now();
        return points.map((p, i) => ({
            id: `mtn_${now}_${i}_${Math.random().toString(36).slice(2, 7)}`,
            kind: 'mountain',
            x: p.x,
            y: p.y,
            baseLayer: base,
            peakLayer: peak,
            baseRadius: s.baseRadius,
            seed: now + i,
            layerGap: s.layerGap,
            // P035 — stamp brush colors onto new mountains so the user
            // sees their picked gradient immediately.
            baseColor: s.baseColor,
            peakColor: s.peakColor,
            // P042 — stamp the brush steepness onto new mountains.
            steepness: s.steepness,
        }));
    }

    private ensureHistory(): void {
        if (!this.editorState) return;
        if (!this.history) {
            this.history = new EditorHistory<TrackBundle>(this.editorState.toBundle());
        }
    }

    private commitHistory(kind: string): void {
        if (!this.editorState) return;
        this.ensureHistory();
        this.history?.push(this.editorState.toBundle(), kind);
        this.refreshDirtyIndicator();
        this.refreshUndoButtons();
    }

    private refreshUndoButtons(): void {
        if (!this.editorUI) return;
        this.editorUI.setUndoState(this.history?.canUndo() ?? false, this.history?.canRedo() ?? false);
    }

    /** Compare current updatedAt to the last-saved snapshot; toggles Save *. */
    private refreshDirtyIndicator(): void {
        if (!this.editorUI || !this.editorState) return;
        this.editorUI.setSaveDirty(this.computeDirty());
    }

    private computeDirty(): boolean {
        if (!this.editorState) return false;
        return this.lastSavedAt === null || this.editorState.updatedAt > this.lastSavedAt;
    }

    /**
     * P096 — fork-on-edit. If the loaded bundle was a `shared_*` track
     * AND the user has modified it, mint a fresh `custom_<uuid>` id
     * (and tag the name) before persisting. Original shared bundle in
     * localStorage stays untouched. No-op for built-in / already-
     * custom tracks, or for unmodified shared tracks (so opening a
     * shared track and immediately closing it doesn't fork).
     */
    private maybeForkBeforePersist(): boolean {
        if (!this.editorState) return false;
        if (!this.editorState.trackId.startsWith('shared_')) return false;
        if (!this.computeDirty()) return false;
        this.editorState.forkAsCustom();
        return true;
    }

    private restoreFromHistory(snapshot: TrackBundle | null): void {
        if (!snapshot || !this.editorState || !this.editorPath || !this.editorUI) return;
        this.editorState.fromBundle(snapshot);
        this.editorPath.setNodes(this.editorState.centerPath);
        this.selectedNodeId = null;
        this.selectedNodeIds = new Set();
        this.selectedHandle = null;
        this.editorState.markDirty();
        this.editorUI.updateValues(this.editorState);
        this.editorUI.updateNodeSelection(null, this.editorState.centerPath);
        this.refreshSeamOverrideUI();
        this.updateMountainEditUI();
        this.refreshUndoButtons();
        this.rerenderRequested = true;
    }

    private activateTool(tool: EditorTool): void {
        this.currentTool = tool;
        this.editorUI?.setActiveTool(tool);
    }

    private isTextInputFocused(): boolean {
        const el = document.activeElement;
        if (!el) return false;
        const tag = el.tagName;
        return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (el as HTMLElement).isContentEditable;
    }

    private fitViewToContent(): void {
        if (!this.editorViewport || !this.editorState) return;
        const nodes = this.editorState.centerPath;
        if (nodes.length === 0) {
            this.editorViewport.reset(this.editorState.mapSize);
            return;
        }
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        for (const n of nodes) {
            if (n.x < minX) minX = n.x;
            if (n.y < minY) minY = n.y;
            if (n.x > maxX) maxX = n.x;
            if (n.y > maxY) maxY = n.y;
        }
        // 10% padding around the centerline bbox.
        const padX = (maxX - minX) * 0.1 + 50;
        const padY = (maxY - minY) * 0.1 + 50;
        this.editorViewport.fitToView({ minX: minX - padX, minY: minY - padY, maxX: maxX + padX, maxY: maxY + padY }, 0);
    }

    // E19.1 — push resolved light state into the chrome. `usingGlobal`
    // = true means bundle.light is unset and we're showing the global
    // default. Editor sliders write to bundle.light; the "Save as
    // global default" button calls back into setGlobalLight.
    private refreshLightUI(): void {
        if (!this.editorUI) return;
        const trackLight = this.editorState?.light;
        const resolved = resolveLight(trackLight);
        this.editorUI.setLight(resolved, trackLight === undefined);
    }

    // E20.3 — push the current track's background layer stack into
    // the chrome's panel.
    private refreshBackgroundLayersUI(): void {
        if (!this.editorUI) return;
        this.editorUI.setBackgroundLayers(this.editorState?.backgroundLayers ?? []);
    }

    private refreshSeamOverrideUI(): void {
        if (!this.editorUI || !this.editorState) return;
        if (!this.selectedNodeId || !this.editorState.isSeamNode(this.selectedNodeId)) {
            this.editorUI.setSeamOverrideUI(false);
            return;
        }
        const override = this.editorState.getSeamOverride(this.selectedNodeId);
        this.editorUI.setSeamOverrideUI(
            true,
            override?.kind ?? 'portal',
            override?.launchZVelocity ?? 0,
            override?.rampLengthFraction ?? 0.5,
        );
    }

    private hitTestTerrainFeature(worldX: number, worldY: number): string | null {
        if (!this.editorState) return null;
        // Iterate in reverse so the most recently placed mountain wins.
        for (let i = this.editorState.terrainFeatures.length - 1; i >= 0; i--) {
            const f = this.editorState.terrainFeatures[i];
            // SMALL hit target around the peak — clicking anywhere within
            // ~30% of the base radius selects the mountain. The rest of
            // the visible footprint stays available for marquee selection
            // (otherwise 20 large mountains would block every empty-space
            // click). Y is squashed by 0.7 to match the preview ellipse.
            const hitR = Math.min(f.baseRadius * 0.3, 80);
            const dx = worldX - f.x;
            const dy = (worldY - f.y) / 0.7;
            if (dx * dx + dy * dy <= hitR * hitR) return f.id;
        }
        return null;
    }

    private hitTestDecoration(worldX: number, worldY: number, radius: number = 32): string | null {
        if (!this.editorState) return null;
        // Iterate in reverse so the most recently placed decoration wins.
        for (let i = this.editorState.decorations.length - 1; i >= 0; i--) {
            const d = this.editorState.decorations[i];
            const dx = d.x - worldX;
            const dy = d.y - worldY;
            const r = radius * (d.scale ?? 1);
            if (dx * dx + dy * dy <= r * r) return d.id;
        }
        return null;
    }

    private handleDecorTool(worldX: number, worldY: number): void {
        if (!this.editorState) return;
        const sprite = this.pickedSprite?.src ?? 'assets/decor/palm.svg';
        const scale = this.pickedSprite?.defaultScale ?? 1;
        const decoration = {
            id: 'd_' + Math.random().toString(36).slice(2, 11),
            sprite,
            x: worldX,
            y: worldY,
            scale,
            rotation: 0,
            aboveLayer: 1,
        };
        this.editorState.addDecoration(decoration);
        this.selectedDecorationId = decoration.id;
    }

    private handleMouseMove(e: MouseEvent): void {
        if (!this.editorViewport || !this.editorState || !this.editorPath) return;

        const rect = this.editorCanvas!.getBoundingClientRect();
        const screenX = e.clientX - rect.left;
        const screenY = e.clientY - rect.top;
        const world = this.editorViewport.screenToWorld(screenX, screenY);

        // 8.4 — always track cursor world position so overlays (car silhouette,
        // depth HUD in E09) follow it regardless of drag state.
        this.cursorWorld = world;

        if (this.isDragging && this.dragStart) {
            const dx = world.x - this.dragStart.x;
            const dy = world.y - this.dragStart.y;

            if (this.currentTool === 'pen' && this.isCreatingNode) {
                this.handlePenToolDrag(dx, dy);
            } else if (this.currentTool === 'select') {
                this.handleSelectToolDrag(world.x, world.y, dx, dy);
            } else if (this.currentTool === 'brush' && this.brushDragPath) {
                this.brushDragPath.push({ x: world.x, y: world.y });
            } else if (this.currentTool === 'mountain' && this.mountainDragPath) {
                this.mountainDragPath.push({ x: world.x, y: world.y });
            }
        }

        // E14 UX — cursor feedback. Lets the user see that hovering a
        // decoration with Alt/Shift held changes the drag verb.
        this.updateCanvasCursor(world, e);
    }

    private updateCanvasCursor(world: { x: number; y: number }, e: MouseEvent): void {
        if (!this.editorCanvas || !this.editorState) return;
        let cursor = 'default';
        if (this.currentTool === 'select') {
            if (this.marqueeDrag) {
                cursor = 'crosshair';
            } else if (this.isDragging) {
                cursor = 'grabbing';
            } else {
                const hoveredDeco = this.hitTestDecoration(world.x, world.y);
                const hoveredMtn = hoveredDeco ? null : this.hitTestTerrainFeature(world.x, world.y);
                if (hoveredDeco) {
                    if (e.altKey) cursor = 'crosshair';      // rotate
                    else if (e.shiftKey) cursor = 'ew-resize'; // scale
                    else cursor = 'grab';
                } else if (hoveredMtn) {
                    // Selected mountain hover shows the drag affordance;
                    // unselected just shows a pointer. Any mountain in the
                    // selection counts (not just the primary) — dragging
                    // one moves/scales the whole group. P038 — alt+drag
                    // scales (shift was conflicting with multi-select).
                    if (this.selectedTerrainFeatureIds.has(hoveredMtn)) {
                        cursor = e.altKey ? 'ew-resize' : 'move';
                    } else {
                        cursor = 'pointer';
                    }
                } else if (this.editorPath?.hitTestNode(world, 15)) {
                    cursor = 'grab';
                }
            }
        } else if (this.currentTool === 'pen') {
            cursor = 'crosshair';
        } else if (this.currentTool === 'decor') {
            cursor = this.pickedSprite ? 'copy' : 'help';
        } else if (this.currentTool === 'brush') {
            cursor = this.pickedSprite ? 'crosshair' : 'help';
        } else if (this.currentTool === 'finish') {
            cursor = 'crosshair';
        } else if (this.currentTool === 'mountain') {
            cursor = 'cell';
        }
        if (this.editorCanvas.style.cursor !== cursor) {
            this.editorCanvas.style.cursor = cursor;
        }
    }

    private handleMouseUp(e: MouseEvent): void {
        const wasDragging = this.isDragging;
        const hadHandleSelected = !!this.selectedHandle;
        if (this.marqueeDrag && this.editorState) {
            const { fromWorld, toWorld, additive } = this.marqueeDrag;
            const inside = nodesInRect(this.editorState.centerPath, {
                x0: fromWorld.x, y0: fromWorld.y, x1: toWorld.x, y1: toWorld.y,
            });
            if (additive) {
                for (const id of inside) this.selectedNodeIds.add(id);
            } else {
                this.selectedNodeIds = new Set(inside);
            }
            this.selectedNodeId = this.selectedNodeIds.size > 0
                ? (inside[0] ?? this.selectedNodeIds.values().next().value ?? null)
                : null;
            // 15.5 — marquee also picks mountains whose center lies inside.
            const minX = Math.min(fromWorld.x, toWorld.x);
            const maxX = Math.max(fromWorld.x, toWorld.x);
            const minY = Math.min(fromWorld.y, toWorld.y);
            const maxY = Math.max(fromWorld.y, toWorld.y);
            const mtnInside = this.editorState.terrainFeatures
                .filter(f => f.x >= minX && f.x <= maxX && f.y >= minY && f.y <= maxY)
                .map(f => f.id);
            if (additive) {
                for (const id of mtnInside) this.selectedTerrainFeatureIds.add(id);
            } else {
                this.selectedTerrainFeatureIds = new Set(mtnInside);
            }
            if (this.selectedTerrainFeatureIds.size === 0) {
                this.selectedTerrainFeatureId = null;
            } else if (!this.selectedTerrainFeatureId || !this.selectedTerrainFeatureIds.has(this.selectedTerrainFeatureId)) {
                this.selectedTerrainFeatureId = mtnInside[0] ?? this.selectedTerrainFeatureIds.values().next().value ?? null;
            }
            this.marqueeDrag = null;
            this.updateEditorUI();
            this.updateNodeWidthControl();
            this.updateMountainEditUI();
        }
        // 10.3 — finalise brush stroke into actual decorations as one undo entry.
        if (this.currentTool === 'brush' && this.brushDragPath && this.editorState) {
            const sprite = this.pickedSprite?.src ?? 'assets/decor/palm.svg';
            const stamps = computeBrushStamps(this.brushDragPath, this.brushSettings);
            const decos = stampsToDecorations(stamps, sprite, this.brushSettings.aboveLayer);
            for (const d of decos) this.editorState.addDecoration(d);
            if (decos.length > 0) {
                this.editorState.markDirty();
                this.commitHistory('brush-stroke');
            }
            this.brushDragPath = null;
        }
        // E15 — finalise mountain stroke into TerrainFeatures.
        if (this.currentTool === 'mountain' && this.mountainDragPath && this.editorState) {
            const features = this.mountainsFromPath(this.mountainDragPath);
            for (const f of features) this.editorState.addTerrainFeature(f);
            if (features.length > 0) {
                this.editorState.markDirty();
                this.commitHistory('mountain-stroke');
                this.rerenderRequested = true;
                showToast(`Placed ${features.length} mountain${features.length === 1 ? '' : 's'} (Cmd+Z to undo)`, 'success');
            }
            this.mountainDragPath = null;
        }
        // E15 / 15.5 — finalise mountain move/scale into one history entry.
        // Anchor's origin row decides whether anything changed (anchor is
        // always in `partners`); same verb applies to the whole group.
        if (wasDragging && this.selectedTerrainFeatureId && this.mountainDragAnchor && this.editorState) {
            const f = this.editorState.terrainFeatures.find(t => t.id === this.selectedTerrainFeatureId);
            if (f) {
                const moved = f.x !== this.mountainDragAnchor.originX || f.y !== this.mountainDragAnchor.originY;
                const scaled = f.baseRadius !== this.mountainDragAnchor.originRadius;
                const n = this.mountainDragAnchor.partners.size;
                if (scaled) {
                    this.commitHistory('scale-mountain');
                    showToast(
                        n > 1 ? `Scaled ${n} mountains` : `Mountain radius: ${Math.round(f.baseRadius)}`,
                        'info', 1200,
                    );
                } else if (moved) {
                    this.commitHistory('move-mountain');
                    if (n > 1) showToast(`Moved ${n} mountains`, 'info', 1200);
                }
            }
            this.mountainDragAnchor = null;
            this.updateMountainEditUI();
        }
        if (wasDragging && this.currentTool !== 'brush' && this.currentTool !== 'mountain' && this.selectedTerrainFeatureIds.size === 0 && this.editorState) {
            // One history entry per drag interaction (drag-handle drag-node drag-group).
            this.commitHistory(hadHandleSelected ? 'drag-handle' : 'drag-node');
        }
        this.isDragging = false;
        this.isCreatingNode = false;
        this.dragStart = null;
        this.groupDragLastWorld = null;
    }

    private handleDoubleClick(e: MouseEvent): void {
        if (!this.editorViewport || !this.editorState || !this.editorPath) return;
        
        const rect = this.editorCanvas!.getBoundingClientRect();
        const screenX = e.clientX - rect.left;
        const screenY = e.clientY - rect.top;
        const world = this.editorViewport.screenToWorld(screenX, screenY);
        
        if (this.currentTool === 'select') {
            const nodeId = this.editorPath.hitTestNode(world, 15);
            if (nodeId) {
                this.editorPath.toggleNodeType(nodeId);
                this.editorState.markDirty();
                this.updateEditorUI();
            }
        }
    }

    private handlePenToolDown(x: number, y: number): void {
        if (!this.editorState || !this.editorPath || !this.editorViewport) return;
        
        if (this.editorState.centerPath.length >= 2) {
            const closest = this.editorPath.getClosestPoint({ x, y });
            if (closest) {
                const distance = Math.sqrt(
                    Math.pow(closest.point.x - x, 2) + 
                    Math.pow(closest.point.y - y, 2)
                );
                const worldThresh = EditorManager.INSERTION_THRESHOLD_PX / this.editorViewport.getTransform().scale;
                
                if (distance <= worldThresh) {
                    const newNode = this.editorPath.insertNodeAtT(closest.t);
                    this.editorState.centerPath = this.editorPath.getNodes();
                    this.editorState.markDirty();
                    
                    this.selectedNodeId = newNode.id;
                    this.selectedHandle = null;
                    this.editorUI?.updateNodeSelection(this.selectedNodeId, this.editorState.centerPath); this.refreshSeamOverrideUI();
                    this.updateNodeWidthControl();
                    
                    this.currentTool = 'select';
                    this.editorUI?.setActiveTool('select');
                    
                    return;
                }
            }
        }
        
        const node = this.editorPath.addNode(x, y, 'corner');
        this.editorState.addNode(node);
        this.selectedNodeId = node.id;
        this.isCreatingNode = true;
        this.isDragging = true;
    }

    private handlePenToolDrag(dx: number, dy: number): void {
        if (!this.editorState || !this.editorPath || !this.selectedNodeId) return;
        
        const node = this.editorState.centerPath.find(n => n.id === this.selectedNodeId);
        if (node) {
            node.type = 'smooth';
            const handleOut = { x: dx, y: dy };
            this.editorPath.updateHandle(this.selectedNodeId, 'out', handleOut, true);
            this.editorState.markDirty();
        }
    }

    private handleSelectToolDown(x: number, y: number): void {
        if (!this.editorState || !this.editorPath) return;

        const handleHit = this.editorPath.hitTestHandle({ x, y }, 10);
        if (handleHit) {
            this.selectedHandle = handleHit;
            this.selectedNodeId = handleHit.nodeId;
            // Handle drag doesn't affect multi-selection.
            this.isDragging = true;
            this.updateEditorUI();
            return;
        }

        const nodeId = this.editorPath.hitTestNode({ x, y }, 15);
        if (!nodeId) {
            // 10.2 — try a decoration hit-test before falling through to marquee.
            const decoId = this.hitTestDecoration(x, y);
            if (decoId) {
                this.selectedDecorationId = decoId;
                this.selectedTerrainFeatureId = null;
                this.selectedTerrainFeatureIds = new Set();
                this.updateMountainEditUI();
                this.selectedNodeId = null;
                this.selectedNodeIds = new Set();
                this.selectedHandle = null;
                this.isDragging = true;
                this.groupDragLastWorld = { x, y };
                return;
            }
            // E15 / 15.5 — terrain feature (mountain) hit-test. Shift toggles
            // membership in the selection set; plain click replaces unless the
            // mountain was already in the set (then keep set, just set primary
            // so the user can drag the whole group).
            const mtnId = this.hitTestTerrainFeature(x, y);
            if (mtnId) {
                this.selectedDecorationId = null;
                this.selectedNodeId = null;
                this.selectedNodeIds = new Set();
                this.selectedHandle = null;
                if (this.modifierKeys.shift) {
                    if (this.selectedTerrainFeatureIds.has(mtnId)) {
                        this.selectedTerrainFeatureIds.delete(mtnId);
                        if (this.selectedTerrainFeatureId === mtnId) {
                            this.selectedTerrainFeatureId = this.selectedTerrainFeatureIds.values().next().value ?? null;
                        }
                    } else {
                        this.selectedTerrainFeatureIds.add(mtnId);
                        this.selectedTerrainFeatureId = mtnId;
                    }
                } else if (this.selectedTerrainFeatureIds.has(mtnId)) {
                    this.selectedTerrainFeatureId = mtnId;
                } else {
                    this.selectedTerrainFeatureIds = new Set([mtnId]);
                    this.selectedTerrainFeatureId = mtnId;
                }
                const f = this.editorState.terrainFeatures.find(t => t.id === this.selectedTerrainFeatureId);
                if (f && this.selectedTerrainFeatureIds.size > 0) {
                    const partners = new Map<string, { x: number; y: number; r: number }>();
                    for (const id of this.selectedTerrainFeatureIds) {
                        const p = this.editorState.terrainFeatures.find(t => t.id === id);
                        if (p) partners.set(id, { x: p.x, y: p.y, r: p.baseRadius });
                    }
                    this.mountainDragAnchor = {
                        offsetX: x - f.x,
                        offsetY: y - f.y,
                        originX: f.x,
                        originY: f.y,
                        originRadius: f.baseRadius,
                        partners,
                    };
                    this.isDragging = true;
                }
                this.updateMountainEditUI();
                return;
            }
        }
        if (nodeId) {
            // 9.1 — locked layers ignore clicks (selection passes through).
            const hitNode = this.editorState.centerPath.find(n => n.id === nodeId);
            const hitLayer = hitNode?.layer ?? 0;
            if (this.layerPanel?.getEffectiveState(hitLayer).locked) {
                // Treat as empty-space click for marquee behaviour.
                this.marqueeDrag = { fromWorld: { x, y }, toWorld: { x, y }, additive: this.modifierKeys.shift };
                this.isDragging = true;
                return;
            }
            // Clicking a node clears any decoration / terrain selection.
            this.selectedDecorationId = null;
            this.selectedTerrainFeatureId = null;
            this.selectedTerrainFeatureIds = new Set();
            this.updateMountainEditUI();
            this.selectedHandle = null;
            if (this.modifierKeys.shift) {
                this.selectedNodeIds = toggleSelection(this.selectedNodeIds, nodeId);
                this.selectedNodeId = this.selectedNodeIds.has(nodeId) ? nodeId : (this.selectedNodeIds.values().next().value ?? null);
            } else if (!this.selectedNodeIds.has(nodeId)) {
                // Plain click on an unselected node: replace selection.
                this.selectedNodeIds = new Set([nodeId]);
                this.selectedNodeId = nodeId;
            } else {
                // Plain click on an already-selected node: keep selection, set primary.
                this.selectedNodeId = nodeId;
            }
            this.isDragging = true;
            this.groupDragLastWorld = { x, y };
            this.updateEditorUI();
            this.updateNodeWidthControl();
            return;
        }

        // Empty space: start marquee unless shift (additive empty click is a no-op).
        this.marqueeDrag = { fromWorld: { x, y }, toWorld: { x, y }, additive: this.modifierKeys.shift };
        this.isDragging = true;
        if (!this.modifierKeys.shift) {
            this.selectedNodeIds = new Set();
            this.selectedNodeId = null;
            this.selectedHandle = null;
            this.selectedDecorationId = null;
            this.selectedTerrainFeatureId = null;
            this.selectedTerrainFeatureIds = new Set();
        }
        this.updateEditorUI();
        this.updateNodeWidthControl();
        this.updateMountainEditUI();
    }

    private handleSelectToolDrag(worldX: number, worldY: number, dx: number, dy: number): void {
        if (!this.editorState || !this.editorPath) return;

        // Live marquee update — render() reads this to draw the rect.
        if (this.marqueeDrag) {
            this.marqueeDrag.toWorld = { x: worldX, y: worldY };
            return;
        }

        // E15 / 15.5 — selected mountain(s): plain drag = move every
        // selected mountain by the same world delta. Shift+drag = scale
        // every selected mountain by the same ratio (anchor radius
        // grows/shrinks to match cursor distance from anchor center;
        // partners scale by the resulting ratio around their own
        // origins).
        if (this.selectedTerrainFeatureId && this.mountainDragAnchor) {
            const anchor = this.mountainDragAnchor;
            const features = this.editorState.terrainFeatures;
            // P038 — alt+drag scales (was shift+drag, which doubled with
            // the shift+click multi-select toggle in handleSelectToolDown
            // and caused phantom selection changes during resize).
            if (this.modifierKeys.alt) {
                // Scale: clamp anchor to a sane minimum so it stays findable.
                const r = Math.max(20, Math.hypot(worldX - anchor.originX, worldY - anchor.originY));
                const ratio = r / Math.max(1, anchor.originRadius);
                for (const [id, p] of anchor.partners) {
                    const f = features.find(t => t.id === id);
                    if (f) f.baseRadius = Math.max(20, p.r * ratio);
                }
            } else {
                // Move: derive delta from anchor's original pose + click offset.
                const ax = worldX - anchor.offsetX;
                const ay = worldY - anchor.offsetY;
                const dxw = ax - anchor.originX;
                const dyw = ay - anchor.originY;
                for (const [id, p] of anchor.partners) {
                    const f = features.find(t => t.id === id);
                    if (f) { f.x = p.x + dxw; f.y = p.y + dyw; }
                }
            }
            this.editorState.markDirty();
            this.rerenderRequested = true;
            return;
        }

        // 10.2 — selected decoration: drag moves it; R+drag rotates around
        // its centre; S+drag uniformly scales it.
        if (this.selectedDecorationId) {
            const d = this.editorState.decorations.find(x => x.id === this.selectedDecorationId);
            if (d) {
                if (this.modifierKeys.alt && this.groupDragLastWorld) {
                    // alt (option) + drag: rotate around the decoration center.
                    const a0 = Math.atan2(this.groupDragLastWorld.y - d.y, this.groupDragLastWorld.x - d.x);
                    const a1 = Math.atan2(worldY - d.y, worldX - d.x);
                    d.rotation = (d.rotation ?? 0) + (a1 - a0);
                    this.editorState.markDirty();
                    this.groupDragLastWorld = { x: worldX, y: worldY };
                } else if (this.modifierKeys.shift && this.groupDragLastWorld) {
                    // shift+drag: uniform scale by radial distance ratio.
                    const r0 = Math.hypot(this.groupDragLastWorld.x - d.x, this.groupDragLastWorld.y - d.y);
                    const r1 = Math.hypot(worldX - d.x, worldY - d.y);
                    if (r0 > 0.01) {
                        const factor = r1 / r0;
                        d.scale = Math.max(0.1, Math.min(5, (d.scale ?? 1) * factor));
                        this.editorState.markDirty();
                    }
                    this.groupDragLastWorld = { x: worldX, y: worldY };
                } else {
                    d.x = worldX;
                    d.y = worldY;
                    this.editorState.markDirty();
                }
                return;
            }
        }

        if (this.selectedHandle) {
            let handleVector = { x: dx, y: dy };

            if (this.modifierKeys.shift) {
                const angle = Math.atan2(handleVector.y, handleVector.x);
                const constrainedAngle = Math.round(angle / (Math.PI / 12)) * (Math.PI / 12);
                const magnitude = Math.sqrt(handleVector.x * handleVector.x + handleVector.y * handleVector.y);
                handleVector = {
                    x: Math.cos(constrainedAngle) * magnitude,
                    y: Math.sin(constrainedAngle) * magnitude
                };
            }

            const mirrorSymmetric = !this.modifierKeys.alt;
            this.editorPath.updateHandle(this.selectedHandle.nodeId, this.selectedHandle.handle, handleVector, mirrorSymmetric);
            this.editorState.markDirty();
        } else if (this.selectedNodeIds.size > 1 && this.groupDragLastWorld) {
            // Group drag: move every selected node by the delta from the last frame.
            const stepDx = worldX - this.groupDragLastWorld.x;
            const stepDy = worldY - this.groupDragLastWorld.y;
            for (const id of this.selectedNodeIds) {
                const node = this.editorState.centerPath.find(n => n.id === id);
                if (node) {
                    this.editorState.updateNode(id, { x: node.x + stepDx, y: node.y + stepDy });
                }
            }
            this.groupDragLastWorld = { x: worldX, y: worldY };
        } else if (this.selectedNodeId) {
            this.editorState.updateNode(this.selectedNodeId, { x: worldX, y: worldY });
            this.groupDragLastWorld = { x: worldX, y: worldY };
        }
    }

    private handleFinishTool(x: number, y: number): void {
        if (!this.editorState || !this.editorPath) return;
        
        const closest = this.editorPath.getClosestPoint({ x, y });
        if (closest) {
            const normal = this.editorPath.getNormalAt(closest.t);
            if (normal) {
                const halfWidth = this.editorState.defaultWidth / 2;
                const finishLine = {
                    a: {
                        x: closest.point.x - normal.x * halfWidth,
                        y: closest.point.y - normal.y * halfWidth
                    },
                    b: {
                        x: closest.point.x + normal.x * halfWidth,
                        y: closest.point.y + normal.y * halfWidth
                    }
                };
                this.editorState.setFinishLine(finishLine);
            }
        }
    }

    private updateEditorUI(): void {
        if (this.editorUI && this.editorState) {
            this.editorUI.updateNodeSelection(this.selectedNodeId, this.editorState.centerPath); this.refreshSeamOverrideUI();
        }
    }

    private updateNodeWidthControl(): void {
        if (this.editorUI && this.editorState) {
            if (this.selectedNodeId) {
                const node = this.editorState.centerPath.find(n => n.id === this.selectedNodeId);
                this.editorUI.setNodeWidthControlEnabled(true);
                this.editorUI.setNodeWidthControlValue(node?.widthScale ?? 1.0);
                this.editorUI.setNodeLayerControlEnabled(true);
                this.editorUI.setNodeLayerControlValue(node?.layer ?? 0);
            } else {
                this.editorUI.setNodeWidthControlEnabled(false);
                this.editorUI.setNodeLayerControlEnabled(false);
            }
        }
    }

    public render(): void {
        if (!this.editorCtx || !this.editorViewport || !this.editorState) return;

        // 9.1 — keep the layer panel in sync with the centerline.
        this.syncLayerPanel();

        // E21 — mirror the runtime day cycle into the slider every
        // frame so the slider tracks the moving sun while auto.
        const dc = this.config.callbacks?.getTimeOfDay?.();
        if (dc && this.editorUI) this.editorUI.setDayCycle(dc.t, dc.auto);

        // Clear canvas
        this.editorCtx.setTransform(1, 0, 0, 1, 0, 0);
        this.editorCtx.fillStyle = '#1a1a1a';
        this.editorCtx.fillRect(0, 0, this.editorCanvas!.width, this.editorCanvas!.height);

        // Apply viewport transform
        this.editorViewport.applyTransform(this.editorCtx);

        // Draw grid
        this.drawGrid();

        // P030 — full layer-aware editor compositing. One walk over the
        // used layers (low to high) painting CHUNK regions then MOUNTAIN
        // rings at each L, matching compositeTrack's runtime order. A
        // ring at L=2 sits on top of a chunk at L=2; rings at L<2 are
        // covered by the L=2 chunk. Replaces the old "ghost preview +
        // terrain preview, each painted as a single all-or-nothing
        // pass" that always put mountains on top regardless of layer.
        this.drawLayeredScene();

        // Centerline nodes, finish line, decorations — authoring
        // overlays. Always painted on top so the author can always see
        // / click them. Mountain selection halos also live here.
        this.drawCenterlineNodes();
        this.drawFinishLine();
        this.drawDecorations();
        this.drawMountainSelectionHalos();

        // 8.4 — scale anchor: a 1:1 car silhouette at the cursor.
        if (this.showScaleAnchor && this.cursorWorld) {
            this.drawScaleAnchorCar(this.cursorWorld.x, this.cursorWorld.y);
        }

        // 8.3 — marquee rect (drawn last so it overlays geometry).
        if (this.marqueeDrag) {
            this.drawMarquee();
        }

        // 10.3 — brush ghost preview while dragging.
        if (this.brushDragPath && this.brushDragPath.length > 0) {
            this.drawBrushGhost();
        }

        // E15 — mountain ghost preview while dragging.
        if (this.mountainDragPath && this.mountainDragPath.length > 0) {
            this.drawMountainGhost();
        }

        // Reset transform for UI
        this.editorViewport.resetTransform(this.editorCtx);

        // 8.4 — zoom HUD bottom-right.
        this.drawZoomHUD();
        // 9.3 — cursor depth HUD just above the zoom HUD.
        if (this.showDepthHUD) this.drawDepthHUD();
        // 9.4 — cross-section diagram in the bottom-left corner.
        if (this.showCrossSection) this.drawCrossSectionDiagram();
        // 10.4 — preview-mode hint bar centered at the bottom.
        if (this.previewMode) this.drawPreviewHint();
    }

    /**
     * P030 — full layer-aware editor compositing.
     *
     * Walks every used layer from lowest to highest and paints, per L:
     *   1. Chunk regions whose `region.layer === L` (the purple/blue
     *      ribbons from chunkByLayer)
     *   2. Mountain rings whose `r.layer === L`
     *
     * Order within a layer matches `WorldRenderer.compositeTrack`: the
     * road chunk paints first and the terrain ring paints on top — so a
     * ring at L=2 covers a chunk at L=2, but rings at L<2 are covered
     * by the L=2 chunk's overpaint. The resulting editor preview
     * matches what the in-game renderer produces.
     *
     * For FLAT tracks (no node has a non-zero layer) there are no
     * chunks, so the legacy outer/inner bounds preview is painted as a
     * single L=0 overlay after the per-layer walk.
     */
    private drawLayeredScene(): void {
        if (!this.editorCtx || !this.editorState || !this.editorViewport) return;
        const ctx = this.editorCtx;
        const state = this.editorState;

        // 1. Compute chunk regions if the track has any layered nodes.
        const hasLayered = state.centerPath.some(n => (n.layer ?? 0) !== 0);
        let chunkedRegions: TrackRegion[] = [];
        if (hasLayered && state.centerPath.length >= 2 && this.editorPath) {
            this.editorPath.setNodes(state.centerPath);
            const samples = this.editorPath.resampleWithParams(state.resampleN);
            if (samples.length >= 2) {
                const widthSeries = samples.map((_, i) => {
                    const idx = Math.min(state.widthProfile.length - 1, i);
                    return state.widthProfile[idx] ?? 1;
                });
                const { extraRegions } = chunkByLayer({
                    centerPath: state.centerPath,
                    samples,
                    defaultWidth: state.defaultWidth,
                    widthProfile: widthSeries,
                    seamOverrides: state.seamOverrides,
                    nodeArcLengthFractions: this.editorPath.getNodeArcLengthFractions(),
                });
                chunkedRegions = extraRegions;
            }
        }
        // Keep `lastChunkedRegions` in sync so depth HUD + cross-section
        // diagram + chunked-import wiring (which read it) stay accurate.
        this.lastChunkedRegions = chunkedRegions;

        // 2. Bucket renderables by layer. P037: mountains render as
        // metaball blobs (cached; rebake when EditorState has mutated).
        if (state.updatedAt !== this.mountainBlobsBakedAt) {
            this.mountainBlobsCache = computeMountainBlobs(state.terrainFeatures);
            this.mountainBlobsBakedAt = state.updatedAt;
        }
        const blobsByLayer = this.mountainBlobsCache;
        const regionsByLayer = new Map<number, TrackRegion[]>();
        for (const region of chunkedRegions) {
            let arr = regionsByLayer.get(region.layer);
            if (!arr) { arr = []; regionsByLayer.set(region.layer, arr); }
            arr.push(region);
        }

        // 3. Sorted layer list (union of blob + region layers).
        const layerSet = new Set<number>();
        for (const L of blobsByLayer.keys()) layerSet.add(L);
        for (const L of regionsByLayer.keys()) layerSet.add(L);
        const layers = [...layerSet].sort((a, b) => a - b);

        const scale = this.editorViewport.getTransform().scale;
        const liftWorld = this.previewMode ? EditorManager.LAYER_LIFT_PX / scale : 0;

        // 4. Per-layer walk.
        for (const L of layers) {
            // 4a. Chunk regions at L — match drawChunkedRibbonPreview's
            // styling (preview-mode drop shadow + lift translate, fill
            // by layerFill, optional open-polyline strokes).
            for (const region of regionsByLayer.get(L) ?? []) {
                const eff = this.layerPanel?.getEffectiveState(region.layer);
                if (eff && !eff.visible) continue;
                const opacity = eff?.opacity ?? 1;
                const fill = layerFill(region.layer, 0.18 * opacity);
                const stroke = layerStroke(region.layer);
                const ring = region.boundaries[0];
                if (!ring || ring.length < 3) continue;
                if (this.previewMode && region.layer > 0) {
                    ctx.save();
                    ctx.fillStyle = 'rgba(0,0,0,0.25)';
                    ctx.beginPath();
                    ctx.moveTo(ring[0][0], ring[0][1]);
                    for (let i = 1; i < ring.length; i++) ctx.lineTo(ring[i][0], ring[i][1]);
                    ctx.closePath();
                    ctx.fill();
                    ctx.restore();
                }
                ctx.save();
                if (this.previewMode) ctx.translate(0, -region.layer * liftWorld);
                ctx.fillStyle = fill;
                ctx.beginPath();
                ctx.moveTo(ring[0][0], ring[0][1]);
                for (let i = 1; i < ring.length; i++) ctx.lineTo(ring[i][0], ring[i][1]);
                ctx.closePath();
                ctx.fill();
                const strokes = region.strokes;
                if (strokes) {
                    ctx.strokeStyle = stroke;
                    ctx.lineWidth = 1.5;
                    for (const line of strokes) {
                        if (line.length < 2) continue;
                        ctx.beginPath();
                        ctx.moveTo(line[0][0], line[0][1]);
                        for (let i = 1; i < line.length; i++) ctx.lineTo(line[i][0], line[i][1]);
                        ctx.stroke();
                    }
                }
                ctx.restore();
            }

            // 4b. Mountain metaball blobs at L. Paint AFTER chunks at
            // the same L (matches WorldRenderer.compositeTrack: per L
            // iteration, surface[L] paints first, then the mountain
            // shapes). Each blob is a closed polygon from marching
            // squares (P037 — replaces per-ring ellipse rendering).
            for (const blob of blobsByLayer.get(L) ?? []) {
                const poly = blob.polygon;
                if (poly.length < 3) continue;
                ctx.beginPath();
                ctx.moveTo(poly[0][0], poly[0][1]);
                for (let i = 1; i < poly.length; i++) ctx.lineTo(poly[i][0], poly[i][1]);
                ctx.closePath();
                ctx.fillStyle = blob.fillCss;
                ctx.fill();
                ctx.lineWidth = 1.5;
                ctx.strokeStyle = blob.strokeCss;
                ctx.stroke();
            }
        }

        // 5. Flat-track fallback: paint the segmented centerline + the
        // legacy outer/inner bounds preview as an L=0 authoring overlay.
        // (For layered tracks the chunk regions above already replace
        // this; the segmented centerline only helps when there are no
        // chunks.)
        if (!hasLayered && state.centerPath.length >= 2 && this.boundsGenerator) {
            const preview = this.boundsGenerator.generateGhostPreview(state);
            this.drawSegmentedCenterline();
            this.drawBoundsPreview(preview.outer, 'rgba(255, 255, 255, 0.5)');
            this.drawBoundsPreview(preview.inner, 'rgba(255, 255, 255, 0.5)');
        }
    }

    /**
     * P030 — Mountain selection halos as an authoring overlay. Painted
     * AFTER everything else in the layered scene so the dashed ring
     * stays visible regardless of what layer the user selected.
     */
    private drawMountainSelectionHalos(): void {
        if (!this.editorCtx || !this.editorState) return;
        if (this.selectedTerrainFeatureIds.size === 0) return;
        const ctx = this.editorCtx;
        for (const f of this.editorState.terrainFeatures) {
            if (f.kind !== 'mountain') continue;
            if (!this.selectedTerrainFeatureIds.has(f.id)) continue;
            const isPrimary = f.id === this.selectedTerrainFeatureId;
            ctx.beginPath();
            ctx.ellipse(f.x, f.y, f.baseRadius * 1.05, f.baseRadius * 0.7 * 1.05, 0, 0, Math.PI * 2);
            ctx.lineWidth = isPrimary ? 3 : 2;
            ctx.strokeStyle = isPrimary ? 'rgba(120, 200, 255, 0.95)' : 'rgba(120, 200, 255, 0.7)';
            ctx.setLineDash([8, 4]);
            ctx.stroke();
            ctx.setLineDash([]);
        }
    }

    private drawMountainGhost(): void {
        if (!this.editorCtx || !this.mountainDragPath) return;
        const ctx = this.editorCtx;
        const s = this.mountainSettings;
        const stamps = this.mountainsFromPath(this.mountainDragPath);
        ctx.save();
        ctx.globalAlpha = 0.5;
        for (const f of stamps) {
            ctx.beginPath();
            ctx.ellipse(f.x, f.y, s.baseRadius, s.baseRadius * 0.7, 0, 0, Math.PI * 2);
            ctx.fillStyle = 'rgba(140, 100, 70, 0.4)';
            ctx.fill();
            ctx.lineWidth = 2;
            ctx.strokeStyle = 'rgba(255,255,255,0.6)';
            ctx.stroke();
        }
        ctx.restore();
    }

    private drawPreviewHint(): void {
        if (!this.editorCtx) return;
        const ctx = this.editorCtx;
        const w = this.editorCanvas!.width;
        const h = this.editorCanvas!.height;
        const text = '2.5D PREVIEW — editing disabled · Tab to return';
        ctx.save();
        ctx.font = '12px monospace';
        const textWidth = ctx.measureText(text).width;
        ctx.fillStyle = 'rgba(255, 207, 102, 0.92)';
        ctx.fillRect((w - textWidth) / 2 - 10, h - 30, textWidth + 20, 22);
        ctx.fillStyle = '#1a1a1a';
        ctx.fillText(text, (w - textWidth) / 2, h - 14);
        ctx.restore();
    }

    private drawCrossSectionDiagram(): void {
        if (!this.editorCtx || !this.cursorWorld || !this.editorState) return;
        const ctx = this.editorCtx;
        const h = this.editorCanvas!.height;
        const panelW = 200;
        const panelH = 130;
        const left = 10;
        const top = h - panelH - 10;
        ctx.save();
        ctx.fillStyle = 'rgba(20,20,20,0.92)';
        ctx.fillRect(left, top, panelW, panelH);
        ctx.strokeStyle = 'rgba(255,255,255,0.15)';
        ctx.lineWidth = 1;
        ctx.strokeRect(left, top, panelW, panelH);
        ctx.font = '10px monospace';
        ctx.fillStyle = '#ffcf66';
        ctx.fillText(`Cross-section @ X=${Math.round(this.cursorWorld.x)}`, left + 8, top + 14);

        const layers = this.usedLayers();
        const present = new Set(layersPresentAtX(this.cursorWorld.x, this.lastChunkedRegions));
        // Determine the cursor's current layer (top of stack, like the HUD).
        const stack = readDepthAt(this.cursorWorld, this.lastChunkedRegions, this.editorState.decorations);
        const youHere = stack.layersAtCursor[stack.layersAtCursor.length - 1] ?? null;

        const bandTop = top + 24;
        const bandArea = panelH - 32;
        const bandHeight = Math.max(10, bandArea / Math.max(1, layers.length));
        // Render bands bottom-up so L0 sits at the bottom of the panel.
        for (let i = 0; i < layers.length; i++) {
            const layer = layers[i];
            const y = bandTop + bandArea - (i + 1) * bandHeight;
            const isPresent = present.has(layer);
            ctx.fillStyle = isPresent ? layerFill(layer, 0.45) : 'rgba(40,40,40,0.55)';
            ctx.fillRect(left + 36, y, panelW - 44, bandHeight - 2);
            ctx.fillStyle = '#e0e0e0';
            ctx.fillText(`L${layer}`, left + 8, y + bandHeight / 2 + 4);
            if (youHere === layer) {
                ctx.fillStyle = '#ff6a3d';
                ctx.fillText('▶', left + 24, y + bandHeight / 2 + 4);
            }
            // Decoration ticks: each decoration whose x is within 10 world units of cursor X.
            for (const d of this.editorState.decorations) {
                if (d.aboveLayer === layer && Math.abs(d.x - this.cursorWorld.x) < 10) {
                    ctx.fillStyle = '#a8e6a8';
                    ctx.fillRect(left + panelW - 14, y + 2, 4, bandHeight - 6);
                }
            }
        }
        ctx.restore();
    }

    private drawDepthHUD(): void {
        if (!this.editorCtx || !this.cursorWorld || !this.editorState) return;
        const readout = readDepthAt(
            this.cursorWorld,
            this.lastChunkedRegions,
            this.editorState.decorations,
        );
        const text = formatDepthReadout(readout);
        const ctx = this.editorCtx;
        const w = this.editorCanvas!.width;
        const h = this.editorCanvas!.height;
        ctx.save();
        ctx.font = '11px monospace';
        const padding = 8;
        const textWidth = ctx.measureText(text).width;
        ctx.fillStyle = 'rgba(0,0,0,0.65)';
        ctx.fillRect(w - textWidth - padding * 3, h - 50, textWidth + padding * 2, 20);
        ctx.fillStyle = '#a8e6a8';
        ctx.fillText(text, w - textWidth - padding * 2, h - 36);
        ctx.restore();
    }

    private drawBrushGhost(): void {
        if (!this.editorCtx || !this.brushDragPath) return;
        const stamps = computeBrushStamps(this.brushDragPath, this.brushSettings);
        const sprite = this.pickedSprite?.src ?? 'assets/decor/palm.svg';
        const img = this.getSpriteImage(sprite);
        const ctx = this.editorCtx;
        ctx.save();
        ctx.globalAlpha = 0.5;
        for (const s of stamps) {
            ctx.save();
            ctx.translate(s.x, s.y);
            ctx.rotate(s.rotation);
            const baseSize = 32 * s.scale;
            if (img && img.complete && img.naturalWidth > 0) {
                const w = baseSize;
                const aspect = img.naturalHeight / img.naturalWidth;
                ctx.drawImage(img, -w / 2, -w * aspect / 2, w, w * aspect);
            } else {
                ctx.fillStyle = 'rgba(168,230,168,0.6)';
                ctx.beginPath();
                ctx.arc(0, 0, baseSize / 2, 0, Math.PI * 2);
                ctx.fill();
            }
            ctx.restore();
        }
        ctx.restore();
    }

    private drawMarquee(): void {
        if (!this.editorCtx || !this.marqueeDrag || !this.editorViewport) return;
        const { fromWorld, toWorld } = this.marqueeDrag;
        const x = Math.min(fromWorld.x, toWorld.x);
        const y = Math.min(fromWorld.y, toWorld.y);
        const w = Math.abs(toWorld.x - fromWorld.x);
        const h = Math.abs(toWorld.y - fromWorld.y);
        const ctx = this.editorCtx;
        const invScale = 1 / this.editorViewport.getTransform().scale;
        ctx.save();
        ctx.fillStyle = 'rgba(80, 160, 255, 0.10)';
        ctx.fillRect(x, y, w, h);
        ctx.strokeStyle = 'rgba(80, 160, 255, 0.95)';
        ctx.lineWidth = 1 * invScale;
        ctx.setLineDash([4 * invScale, 4 * invScale]);
        ctx.strokeRect(x, y, w, h);
        ctx.restore();
    }

    private drawScaleAnchorCar(worldX: number, worldY: number): void {
        if (!this.editorCtx) return;
        // Default car footprint in WORLD units; the editor draws in editor
        // units, so divide by EDITOR_TO_WORLD_SCALE to land at 1:1 visually.
        const s = this.config.configScale.EDITOR_TO_WORLD_SCALE;
        const carW = 14 / s; // ~14 world units wide ≈ default car
        const carL = 26 / s; // ~26 world units long
        const ctx = this.editorCtx;
        ctx.save();
        ctx.translate(worldX, worldY);
        ctx.globalAlpha = 0.55;
        ctx.fillStyle = '#ff6a3d';
        ctx.fillRect(-carL / 2, -carW / 2, carL, carW);
        ctx.globalAlpha = 0.9;
        ctx.strokeStyle = '#fff';
        ctx.lineWidth = 0.5 / (this.editorViewport?.getTransform().scale ?? 1);
        ctx.strokeRect(-carL / 2, -carW / 2, carL, carW);
        ctx.restore();
    }

    private drawZoomHUD(): void {
        if (!this.editorCtx || !this.editorViewport) return;
        const transform = this.editorViewport.getTransform();
        const ctx = this.editorCtx;
        const w = this.editorCanvas!.width;
        const h = this.editorCanvas!.height;
        const text = `zoom ${transform.scale.toFixed(2)}× · ${(1 / transform.scale).toFixed(2)} u/px${this.showScaleAnchor ? ' · 🚗 on' : ''}`;
        ctx.save();
        ctx.font = '11px monospace';
        const padding = 8;
        const textWidth = ctx.measureText(text).width;
        ctx.fillStyle = 'rgba(0,0,0,0.65)';
        ctx.fillRect(w - textWidth - padding * 3, h - 26, textWidth + padding * 2, 20);
        ctx.fillStyle = '#e0e0e0';
        ctx.fillText(text, w - textWidth - padding * 2, h - 12);
        ctx.restore();
    }

    private drawDecorations(): void {
        if (!this.editorCtx || !this.editorState) return;
        const ctx = this.editorCtx;
        const scale = this.editorViewport?.getTransform().scale ?? 1;
        const liftWorld = this.previewMode ? EditorManager.LAYER_LIFT_PX / scale : 0;
        for (const d of this.editorState.decorations) {
            const eff = this.layerPanel?.getEffectiveState(d.aboveLayer);
            if (eff && !eff.visible) continue;
            const img = this.getSpriteImage(d.sprite);
            const isSelected = d.id === this.selectedDecorationId;
            ctx.save();
            ctx.translate(d.x, d.y - d.aboveLayer * liftWorld);
            if (d.rotation) ctx.rotate(d.rotation);
            const baseSize = 32 * (d.scale ?? 1);
            if (img && img.complete && img.naturalWidth > 0) {
                const w = baseSize;
                const aspect = img.naturalHeight / img.naturalWidth;
                ctx.drawImage(img, -w / 2, -w * aspect / 2, w, w * aspect);
            } else {
                // Placeholder while sprite loads.
                ctx.fillStyle = 'rgba(63,154,54,0.5)';
                ctx.beginPath();
                ctx.arc(0, 0, baseSize / 2, 0, Math.PI * 2);
                ctx.fill();
            }
            if (isSelected) {
                ctx.strokeStyle = '#ff6a3d';
                ctx.lineWidth = 2;
                ctx.strokeRect(-baseSize / 2 - 2, -baseSize / 2 - 2, baseSize + 4, baseSize + 4);
            }
            ctx.fillStyle = '#fff';
            ctx.font = '10px sans-serif';
            ctx.fillText(`L${d.aboveLayer}`, -10, baseSize / 2 + 12);
            ctx.restore();
        }
    }

    private getSpriteImage(src: string): HTMLImageElement | null {
        let img = this.spriteImageCache.get(src);
        if (img) return img;
        img = new Image();
        img.src = src;
        this.spriteImageCache.set(src, img);
        return img;
    }

    private drawGrid(): void {
        if (!this.editorCtx || !this.editorViewport) return;
        
        const transform = this.editorViewport.getTransform();
        const gridSize = this.config.configScale.EDITOR_GRID_SIZE;
        const alpha = Math.min(0.3, transform.scale * 0.3);
        
        this.editorCtx.strokeStyle = `rgba(255, 255, 255, ${alpha})`;
        this.editorCtx.lineWidth = 1 / transform.scale;
        
        const startX = Math.floor(-transform.x / transform.scale / gridSize) * gridSize;
        const endX = Math.ceil((this.editorCanvas!.width - transform.x) / transform.scale / gridSize) * gridSize;
        const startY = Math.floor(-transform.y / transform.scale / gridSize) * gridSize;
        const endY = Math.ceil((this.editorCanvas!.height - transform.y) / transform.scale / gridSize) * gridSize;
        
        this.editorCtx.beginPath();
        for (let x = startX; x <= endX; x += gridSize) {
            this.editorCtx.moveTo(x, startY);
            this.editorCtx.lineTo(x, endY);
        }
        for (let y = startY; y <= endY; y += gridSize) {
            this.editorCtx.moveTo(startX, y);
            this.editorCtx.lineTo(endX, y);
        }
        this.editorCtx.stroke();
    }

    /**
     * 9.2 — draw the resampled centerline coloured per segment by the
     * source node's layer. Replaces the old single-yellow polyline so the
     * author can see layer membership flowing along the racing line.
     */
    private drawSegmentedCenterline(): void {
        if (!this.editorCtx || !this.editorState || !this.editorPath) return;
        const state = this.editorState;
        if (state.centerPath.length < 2) return;
        this.editorPath.setNodes(state.centerPath);
        const samples = this.editorPath.resampleWithParams(Math.min(state.resampleN, 128));
        if (samples.length < 2) return;
        const N = state.centerPath.length;
        const ctx = this.editorCtx;
        ctx.lineWidth = 2;
        // Walk consecutive samples and emit a stroke whenever the
        // source-node layer changes (batches same-layer runs to one path).
        let runStart = 0;
        const layerAt = (sFrac: number) => state.centerPath[Math.min(N - 1, Math.floor(sFrac * N))]?.layer ?? 0;
        let curLayer = layerAt(samples[0].sFrac);
        for (let i = 1; i <= samples.length; i++) {
            const nextLayer = i < samples.length ? layerAt(samples[i].sFrac) : -1;
            if (nextLayer !== curLayer || i === samples.length) {
                const eff = this.layerPanel?.getEffectiveState(curLayer);
                if (!eff || eff.visible) {
                    ctx.strokeStyle = layerStroke(curLayer, 0.85);
                    ctx.beginPath();
                    ctx.moveTo(samples[runStart].x, samples[runStart].y);
                    for (let j = runStart + 1; j < i; j++) ctx.lineTo(samples[j].x, samples[j].y);
                    if (i < samples.length) ctx.lineTo(samples[i].x, samples[i].y);
                    ctx.stroke();
                }
                runStart = i;
                curLayer = nextLayer;
            }
        }
    }


    private drawBoundsPreview(bounds: number[][], color: string): void {
        if (!this.editorCtx || bounds.length < 2) return;
        
        this.editorCtx.strokeStyle = color;
        this.editorCtx.lineWidth = 1;
        this.editorCtx.beginPath();
        this.editorCtx.moveTo(bounds[0][0], bounds[0][1]);
        for (let i = 1; i < bounds.length; i++) {
            this.editorCtx.lineTo(bounds[i][0], bounds[i][1]);
        }
        this.editorCtx.closePath();
        this.editorCtx.stroke();
    }

    private drawCenterlineNodes(): void {
        if (!this.editorCtx || !this.editorState || !this.editorViewport) return;
        
        const transform = this.editorViewport.getTransform();
        const nodeSize = 8 / transform.scale;
        const handleSize = 6 / transform.scale;
        
        // Draw handles first
        for (const node of this.editorState.centerPath) {
            const shouldShowHandles = this.currentTool !== 'select' || node.id === this.selectedNodeId;
            
            if (shouldShowHandles) {
                this.editorCtx.strokeStyle = 'rgba(255, 255, 255, 0.6)';
                this.editorCtx.lineWidth = 1 / transform.scale;
                
                if (node.handleOut) {
                    const handlePos = { x: node.x + node.handleOut.x, y: node.y + node.handleOut.y };
                    
                    this.editorCtx.beginPath();
                    this.editorCtx.moveTo(node.x, node.y);
                    this.editorCtx.lineTo(handlePos.x, handlePos.y);
                    this.editorCtx.stroke();
                    
                    const isSelected = this.selectedHandle?.nodeId === node.id && this.selectedHandle?.handle === 'out';
                    this.editorCtx.fillStyle = isSelected ? 'rgba(255, 100, 100, 0.8)' : 'rgba(255, 255, 255, 0.8)';
                    this.editorCtx.beginPath();
                    this.editorCtx.arc(handlePos.x, handlePos.y, handleSize, 0, Math.PI * 2);
                    this.editorCtx.fill();
                }
                
                if (node.handleIn) {
                    const handlePos = { x: node.x + node.handleIn.x, y: node.y + node.handleIn.y };
                    
                    this.editorCtx.beginPath();
                    this.editorCtx.moveTo(node.x, node.y);
                    this.editorCtx.lineTo(handlePos.x, handlePos.y);
                    this.editorCtx.stroke();
                    
                    const isSelected = this.selectedHandle?.nodeId === node.id && this.selectedHandle?.handle === 'in';
                    this.editorCtx.fillStyle = isSelected ? 'rgba(255, 100, 100, 0.8)' : 'rgba(255, 255, 255, 0.8)';
                    this.editorCtx.beginPath();
                    this.editorCtx.arc(handlePos.x, handlePos.y, handleSize, 0, Math.PI * 2);
                    this.editorCtx.fill();
                }
            }
        }
        
        // Draw nodes on top
        for (const node of this.editorState.centerPath) {
            const nodeLayer = node.layer ?? 0;
            const eff = this.layerPanel?.getEffectiveState(nodeLayer);
            if (eff && !eff.visible) continue;
            const isSelected = node.id === this.selectedNodeId || this.selectedNodeIds.has(node.id);
            const isSmooth = node.type === 'smooth';

            // E07.5: tint by layer. Layer 0 keeps the original colour; higher
            // layers shift to distinct hues so the bridge is visually obvious.
            let fill = isSelected ? 'rgba(255, 100, 100, 0.9)' :
                       isSmooth ? 'rgba(100, 150, 255, 0.8)' : 'rgba(255, 255, 100, 0.8)';
            if (nodeLayer > 0 && !isSelected) {
                // Layer tint via palette helper (shared with chunked preview + panel).
                fill = layerSwatch(nodeLayer);
            }
            this.editorCtx.fillStyle = fill;

            this.editorCtx.beginPath();
            if (isSmooth) {
                this.editorCtx.arc(node.x, node.y, nodeSize, 0, Math.PI * 2);
            } else {
                this.editorCtx.rect(node.x - nodeSize, node.y - nodeSize, nodeSize * 2, nodeSize * 2);
            }
            this.editorCtx.fill();

            this.editorCtx.strokeStyle = 'rgba(255, 255, 255, 0.8)';
            this.editorCtx.lineWidth = 2 / transform.scale;
            this.editorCtx.stroke();

            // Small layer label for non-zero layers
            if (nodeLayer > 0) {
                this.editorCtx.fillStyle = 'rgba(255,255,255,0.95)';
                this.editorCtx.font = `${12 / transform.scale}px sans-serif`;
                this.editorCtx.fillText(`L${nodeLayer}`, node.x + nodeSize + 2, node.y + nodeSize - 2);
            }
        }
    }

    private drawFinishLine(): void {
        if (!this.editorCtx || !this.editorState?.finishLine) return;
        
        const line = this.editorState.finishLine;
        this.editorCtx.strokeStyle = 'rgba(0, 255, 0, 0.8)';
        this.editorCtx.lineWidth = 3;
        this.editorCtx.beginPath();
        this.editorCtx.moveTo(line.a.x, line.a.y);
        this.editorCtx.lineTo(line.b.x, line.b.y);
        this.editorCtx.stroke();
    }

    public show(): void {
        if (this.editorCanvas) {
            this.editorCanvas.style.display = 'block';
        }
        if (this.editorUI) {
            this.editorUI.show();
        }
        this.layerPanel?.setVisibility(true);
        this.spritePalette?.setVisibility(true);
    }

    public hide(): void {
        if (this.editorCanvas) {
            this.editorCanvas.style.display = 'none';
        }
        if (this.editorUI) {
            this.editorUI.hide();
        }
        this.layerPanel?.setVisibility(false);
        this.spritePalette?.setVisibility(false);
    }

    public isVisible(): boolean {
        return this.editorCanvas?.style.display !== 'none';
    }

    /** E07 agent facade — direct access for programmatic test/build flows. */
    public getEditorState(): EditorState | null {
        return this.editorState;
    }

    /** E07 agent facade — pull the bounds + chunked regions + auto-transitions
     *  the runtime would see if the current draft were exported right now. */
    public previewExport() {
        if (!this.editorState || !this.boundsGenerator) return null;
        this.ensureDerivedUpToDate();
        return {
            bundle: this.editorState.toBundle(),
            primaryBounds: this.editorState.derived.bounds ?? null,
            primaryBoundsRingCount: (this.editorState.derived.bounds ?? []).length,
            primaryBoundsRingSizes: (this.editorState.derived.bounds ?? []).map(r => r.length),
            nodeLayers: this.editorState.centerPath.map(n => n.layer ?? 0),
        };
    }

    public loadCustomOrEmpty(sessionTrackName: string): void {
        if (!this.editorState || !this.editorPath || !this.editorUI) return;

        if (this.config.deps.Integrations.isCustomTrack(sessionTrackName)) {
            const bundle = this.config.deps.Integrations.getCustomTrackBundle(sessionTrackName);
            if (bundle) {
                this.editorState.fromBundle(bundle);
                this.editorPath.setNodes(this.editorState.centerPath);
                this.editorUI.updateValues(this.editorState);
                // 8.6 — reset history baseline when a fresh track loads.
                this.history = new EditorHistory<TrackBundle>(this.editorState.toBundle());
                // The loaded bundle came from storage — treat as clean.
                this.lastSavedAt = this.editorState.updatedAt;
                this.refreshDirtyIndicator();
                this.refreshUndoButtons();
                this.refreshLightUI();
                this.refreshBackgroundLayersUI();
                return;
            }
        }

        // Start with empty track
        this.editorState = new this.config.deps.EditorState();
        this.editorPath.setNodes([]);
        this.editorUI.updateValues(this.editorState);
        this.history = new EditorHistory<TrackBundle>(this.editorState.toBundle());
        this.lastSavedAt = this.editorState.updatedAt;
        this.refreshDirtyIndicator();
        this.refreshUndoButtons();
        this.refreshLightUI();
        this.refreshBackgroundLayersUI();
    }

    public toBundleAndNormalize(): { bundle: TrackBundle; scaledMapSize: Dimensions } {
        if (!this.editorState || !this.boundsGenerator) {
            throw new Error('Editor not properly initialized');
        }

        // Normalize content to map coordinates first
        this.editorState.normalizeToMap(200);

        // Ensure derived data is up to date
        this.ensureDerivedUpToDate();

        // P096 — if exiting to play with unsaved edits on a shared_*
        // track, fork before the runtime persists. Without this the
        // ModeCoordinator -> handleEditorExport path calls
        // Serializer.saveToLocalStorage(bundle) which would overwrite
        // the shared_* bundle in localStorage with modified content.
        this.maybeForkBeforePersist();

        // Create bundle
        const bundle = this.editorState.toBundle();
        
        // Apply scaled map size
        const s = this.config.configScale.EDITOR_TO_WORLD_SCALE;
        const scaledMapSize = {
            width: Math.round(bundle.mapSize.width * s),
            height: Math.round(bundle.mapSize.height * s)
        };
        
        return { bundle, scaledMapSize };
    }

    private ensureDerivedUpToDate(): void {
        if (!this.editorState || !this.boundsGenerator) return;
        
        if (!this.editorState.isDerivedStale()) {
            return;
        }

        const result = this.boundsGenerator.generateBoundsAndCheckpoints(this.editorState);
        this.editorState.setDerivedBounds(result.bounds, result.checkpoints || []);

        if (result.usedWidthProfile) {
            this.editorState.widthProfile = result.usedWidthProfile.slice();
        }
    }

    public rebuildFromCenterline(): void {
        if (!this.editorState) return;
        const hasManualBounds = (this.editorState.manualBounds?.length ?? 0) > 0;
        if (hasManualBounds && !window.confirm('Discard manual bounds and rebuild from centerline?\n\nThis can be undone with Cmd+Z.')) {
            return;
        }
        // Snapshot BEFORE clearing so Cmd+Z restores the manual bounds.
        this.commitHistory('rebuild-pre');
        this.editorState.clearManualBounds();
        this.ensureDerivedUpToDate();
        this.commitHistory('rebuild');
        showToast('Rebuilt from centerline (Cmd+Z to undo)', 'success');
    }

    public saveCurrent(): void {
        if (!this.editorState || !this.boundsGenerator) {
            showToast('Save failed: editor not ready', 'error');
            return;
        }
        try {
            this.editorState.normalizeToMap(200);
            this.ensureDerivedUpToDate();
            const forked = this.maybeForkBeforePersist();
            const bundle = this.editorState.toBundle();
            this.config.deps.Serializer.saveToLocalStorage(bundle);
            this.lastSavedAt = this.editorState.updatedAt;
            this.refreshDirtyIndicator();
            showToast(forked ? `Forked to: ${bundle.name}` : `Saved: ${bundle.name}`, 'success');
        } catch (error) {
            console.error('Save failed:', error);
            showToast(`Save failed: ${error instanceof Error ? error.message : 'unknown error'}`, 'error', 4000);
        }
    }

    public exportCurrent(): void {
        if (!this.editorState || !this.boundsGenerator) return;
        
        this.editorState.normalizeToMap(200);
        this.ensureDerivedUpToDate();
        
        const bundle = this.editorState.toBundle();
        this.config.deps.Serializer.exportToFile(bundle);
    }

    public async importFile(file: File): Promise<void> {
        if (this.editorState && (this.editorState.centerPath.length > 0 || (this.editorState.decorations?.length ?? 0) > 0)) {
            if (!window.confirm(`Import "${file.name}"?\n\nThis replaces the current track in the editor. You can undo with Cmd+Z.`)) {
                return;
            }
        }
        try {
            const bundle = await this.config.deps.Serializer.importFromFile(file);
            if (this.editorState && this.editorPath && this.editorUI) {
                // Snapshot BEFORE replacing so Cmd+Z restores the prior track.
                this.commitHistory('import-pre');
                this.editorState.fromBundle(bundle);
                this.editorPath.setNodes(this.editorState.centerPath);
                this.editorUI.updateValues(this.editorState);
                this.commitHistory('import');
            }
            this.config.deps.Serializer.saveToLocalStorage(bundle);
            this.lastSavedAt = this.editorState?.updatedAt ?? null;
            this.refreshDirtyIndicator();
            showToast(`Imported: ${bundle.name}`, 'success');
        } catch (error) {
            console.error('Failed to import track:', error);
            showToast(`Import failed: ${error instanceof Error ? error.message : 'unknown error'}`, 'error', 4000);
        }
    }

    public getFinishSpawn(): { x: number; y: number; angle: number } | null {
        if (!this.editorState?.finishLine) return null;
        
        const s = this.config.configScale.EDITOR_TO_WORLD_SCALE;
        const finishCenter = {
            x: (this.editorState.finishLine.a.x + this.editorState.finishLine.b.x) / 2,
            y: (this.editorState.finishLine.a.y + this.editorState.finishLine.b.y) / 2
        };
        
        const dx = this.editorState.finishLine.b.x - this.editorState.finishLine.a.x;
        const dy = this.editorState.finishLine.b.y - this.editorState.finishLine.a.y;
        const angle = Math.atan2(dy, dx) + Math.PI / 2;
        
        return {
            x: finishCenter.x * s,
            y: finishCenter.y * s,
            angle
        };
    }

    public destroy(): void {
        if (this.editorViewport) {
            this.editorViewport.destroy();
        }
        if (this.editorUI) {
            this.editorUI.destroy();
        }
        if (this.editorCanvas && this.editorCanvas.parentNode) {
            this.editorCanvas.parentNode.removeChild(this.editorCanvas);
        }
    }
}
