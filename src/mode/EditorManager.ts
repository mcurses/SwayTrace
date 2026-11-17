import { EditorState, TrackBundle } from '../editor/EditorState';
import { EditorViewport } from '../editor/EditorViewport';
import { EditorPath } from '../editor/EditorPath';
import { BoundsGenerator } from '../editor/BoundsGenerator';
import { chunkByLayer } from '../editor/LayerChunker';
import { nodesInRect, toggleSelection } from '../editor/selection';
import { HistoryManager } from '../editor/HistoryManager';
import { EditorRenderPipeline } from './EditorRenderPipeline';
import { EditorPersistence } from './EditorPersistence';
import { EditorInputHandlers } from './EditorInputHandlers';
import { EditorMountainOps } from './EditorMountainOps';
import { EditorModelOps } from './EditorModelOps';
import { layerFill, layerStroke, layerSwatch } from '../editor/layerPalette';
import { LayerPanelAdapter, DEFAULT_LAYER_STATE } from '../editor/react/LayerPanelReact';
import { readDepthAt, formatDepthReadout, layersPresentAtX } from '../editor/depthLookup';
import { TrackRegion } from '../editor/EditorState';
import { applyBridgeWizard, BridgeWizardOptions, bridgeWizardGate, defaultBridgeTargetLayer } from '../editor/bridgeWizard';
import { ConfirmRequest, rebuildPrompt } from '../editor/confirmCopy';
import { SpritePaletteAdapter, SpriteEntry } from '../editor/react/SpritePaletteReact';
import { computeBrushStamps, stampsToDecorations, BrushSettings } from '../editor/brushTool';
import { EditorTool, MountainSettings, IEditorChrome, IEditorChromeCtor } from '../editor/editorChromeTypes';
import { showToast } from '../editor/toast';
import { finishSpawnFromLine } from '../editor/finishSpawn';
import { TerrainFeature } from '../editor/EditorState';
import { computeMountainBlobs, MountainBlob } from '../editor/mountainMetaball';
import { Serializer } from '../editor/Serializer';
import { DraftStorage, EditorDraft, draftForOpening, readDraft } from '../editor/editorDraft';
import { DraftAutosave } from '../editor/draftAutosave';
import { isEmptyTrackBundle } from '../editor/bundleContent';
import { PublishController } from '../editor/trackPublish';
import { fetchMeResult, fetchProviders, loginUrl } from '../net/AuthClient';
import { publishSharedTrack } from '../net/TrackSharingClient';
import { ExitSituation, shouldWarnBeforeUnload } from './editorExit';
import { Integrations } from '../editor/Integrations';
import { getGlobalLight, resolveLight, setGlobalLight } from '../editor/lightStore';
import { presetToLayers } from '../editor/backgroundPresets';
import { Dimensions } from '../utils/Utils';
import { EDITOR_GRID_SIZE, EDITOR_TO_WORLD_SCALE } from '../config/Scale';

/**
 * S63.10 — screen space the editor's panels cover (px): the action bar on
 * top, the tool palette on the left, the sidebar on the right. A fit (F, a
 * newly opened template or copy, a restored draft) frames the track in the
 * space that is left.
 */
export const EDITOR_PANEL_INSETS = { top: 120, right: 330, bottom: 20, left: 80 } as const;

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
        // E63.6 — Test, Exit and the exit question's answer go to ModeCoordinator.
        onRequestTest?: () => void;
        onRequestExit?: () => void;
        onExitChoice?: (choice: 'save' | 'discard' | 'stay') => void;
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

/** localStorage as the draft slot sees it; every call may throw and the draft code copes. */
function browserDraftStorage(): DraftStorage {
    return {
        getItem: (k) => window.localStorage.getItem(k),
        setItem: (k, v) => window.localStorage.setItem(k, v),
        removeItem: (k) => window.localStorage.removeItem(k),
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
    // E63.7 — the bridge wizard dialog is open.
    private bridgeWizardOpen = false;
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
    // E37.1 — history mechanics live in `HistoryManager`; restoring a
    // snapshot still lives on EditorManager (it touches editorState +
    // editorPath + selection + chrome).
    private history = new HistoryManager();
    // E37.2 — render pipeline.
    private renderPipeline = new EditorRenderPipeline(this);
    // E37.3 — persistence (save/export/import/dirty).
    private persistence = new EditorPersistence(this);
    // E37.4 — input + tool handlers.
    private input = new EditorInputHandlers(this);
    // E37.5 — mountain edit helpers.
    private mountainOps = new EditorMountainOps(this);
    // E45.4 — sliced-model edit helpers.
    private modelOps = new EditorModelOps(this);
    // EditorState.updatedAt at the moment of the last successful save.
    // Drives the Save button's dirty asterisk (E14 follow-up UX cleanup).
    private lastSavedAt: number | null = null;
    // E63.5 — draft autosave (timer runs only while the editor is shown) and
    // the draft that is waiting for the creator's answer, if any.
    private pendingDraft: EditorDraft | null = null;
    // S63.9 — Publish asked while the draft question was open; opens once it is answered.
    private publishAfterDraft = false;
    // S63.9 — the publish dialog's flow (sign-in, save first, update the earlier upload).
    private publisher = new PublishController(
        {
            workingBundle: () => this.getWorkingBundle(),
            needsSave: () => {
                const working = this.getWorkingBundle();
                return !!working && (this.computeDirty() || this.config.deps.Serializer.loadFromLocalStorage(working.id) === null);
            },
            save: () => {
                if (!this.saveCurrent()) return null;
                const saved = this.getWorkingBundle();
                return saved ? this.config.deps.Serializer.loadFromLocalStorage(saved.id) : null;
            },
            storedBundle: (id) => this.config.deps.Serializer.loadFromLocalStorage(id),
        },
        {
            whoAmI: () => fetchMeResult(),
            providers: () => fetchProviders(),
            publish: (bundle, options) => publishSharedTrack(bundle, options),
            storage: browserDraftStorage(),
            get origin(): string { return window.location.origin; },
            loginUrl: (provider) => loginUrl(provider),
            navigate: (url) => window.location.assign(url),
            now: () => Date.now(),
        },
        (state) => this.editorUI?.setPublishDialog(state),
    );
    private draftAutosave = new DraftAutosave({
        store: browserDraftStorage(),
        getUpdatedAt: () => this.editorState?.updatedAt ?? null,
        getBundle: () => this.getWorkingBundle(),
        isDirty: () => this.computeDirty(),
        worthKeeping: (bundle) => shouldWarnBeforeUnload(this.exitSituation(bundle)),
        isPaused: () => this.pendingDraft !== null,
        onFailure: () => showToast('Autosave of your unsaved work failed (browser storage is full or blocked). Save the track or export it.', 'warn', 6000),
        now: () => Date.now(),
        scheduler: { setInterval: (fn, ms) => window.setInterval(fn, ms), clearInterval: (h) => window.clearInterval(h) },
    });
    // E63.5 — closing or reloading the tab with unsaved work asks first.
    private readonly onBeforeUnload = (e: BeforeUnloadEvent): void => {
        const bundle = this.getWorkingBundle();
        if (!bundle || !shouldWarnBeforeUnload(this.exitSituation(bundle))) return;
        e.preventDefault();
        e.returnValue = '';
    };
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
                    // E40.2 — slider stays 0..1 for designer ergonomics
                    // but commits rampLength in world units. Multiplier
                    // matches the bundle migrator so value 0.5 produces
                    // the same world distance as the old fraction 0.5
                    // default (= halfWidth * 0.8).
                    const halfWidth = this.editorState.defaultWidth / 2;
                    const rampLength = halfWidth * 1.6 * value;
                    this.editorState.setSeamOverride(this.selectedNodeId, { rampLength });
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
            onTest: () => {
                this.config.callbacks?.onRequestTest?.();
            },
            onExit: () => this.config.callbacks?.onRequestExit?.(),
            onExitChoice: (choice) => this.config.callbacks?.onExitChoice?.(choice),
            onDraftChoice: (choice) => this.answerDraftPrompt(choice),
            onPublish: () => this.openPublish(),
            onPublishConfirm: () => { void this.publisher.confirmPublish(); },
            onPublishSignIn: (provider) => this.publisher.signIn(provider),
            onPublishClose: () => this.publisher.close(),
            onBridgeWizardSubmit: (options) => this.buildBridge(options),
            onBridgeWizardCancel: () => this.closeBridgeWizard(),
            onMakeBridge: () => this.openBridgeWizard(true),
            onSave: () => this.saveCurrent(),
            onExport: () => this.exportCurrent(),
            onImport: (file) => this.importFile(file),
            onRebuildFromCenterline: () => { void this.rebuildFromCenterline(); },
            onRebakeLighting: () => this.config.callbacks?.onRebakeLighting?.(),
            onUndo: () => this.restoreFromHistory(this.history.undo()),
            onRedo: () => this.restoreFromHistory(this.history.redo()),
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
            // E45.4 — model import dialog "Place": drop at the viewport
            // center so the feature lands where the user is looking.
            onModelFeaturePlace: (feature) => {
                const center = this.viewportCenterWorld();
                this.modelOps.placeModelFeature(feature, center);
                this.rerenderRequested = true;
            },
            onSelectedModelsEdit: (field, value) => this.modelOps.applySelectedModelsEdit(field, value),
            onSelectedModelSliceColorEdit: (i, hex) => this.modelOps.applySelectedModelSliceColor(i, hex),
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
        this.mountainOps.applySelectedMountainsColorEdit(field, value);
    }

    // Re-renders track layers since base/peak/radius affect rendering.
    private applySelectedMountainsEdit(
        field: 'baseLayer' | 'peakLayer' | 'baseRadius' | 'seed' | 'layerGap' | 'steepness',
        value: number,
    ): void {
        this.mountainOps.applySelectedMountainsEdit(field, value);
    }

    // 15.5 — push the current mountain selection into the EditorUI panel.
    // Walks the selected mountains and reports per-field aggregate value
    // (or `null` when values differ across the selection).
    /** E45.4 — world coords at the center of the editor viewport. */
    private viewportCenterWorld(): { x: number; y: number } {
        if (this.editorViewport && this.editorCanvas) {
            return this.editorViewport.screenToWorld(
                this.editorCanvas.width / 2,
                this.editorCanvas.height / 2,
            );
        }
        return { x: 0, y: 0 };
    }

    private updateMountainEditUI(): void {
        this.mountainOps.updateMountainEditUI();
        // E45.4 — terrain selection is shared between kinds; keep the
        // model panel in sync from the same call sites.
        this.modelOps.updateModelEditUI();
    }

    private setupInput(): void {
        this.input.setupInput();
    }

    private handleMouseDown(e: MouseEvent): void {
        this.input.handleMouseDown(e);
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

    /** The nodes the bridge wizard would act on: the multi-selection, or the single selected node. */
    private bridgeSelection(): Set<string> {
        return this.selectedNodeIds.size > 0
            ? new Set(this.selectedNodeIds)
            : (this.selectedNodeId ? new Set([this.selectedNodeId]) : new Set<string>());
    }

    /**
     * Open the bridge wizard (key B, or "Make this a bridge" on the
     * self-crossing hint). It acts on the selected nodes, so with fewer than two
     * it says what to select. From the hint it also switches to the Select tool,
     * which is the tool that draws the selection box.
     */
    private openBridgeWizard(fromHint = false): void {
        if (!this.editorState || !this.editorUI || this.bridgeWizardOpen) return;
        const selected = this.bridgeSelection();
        const gate = bridgeWizardGate(selected.size);
        if ('message' in gate) {
            if (fromHint) this.activateTool('select');
            showToast(gate.message, 'warn', 5000);
            return;
        }
        this.bridgeWizardOpen = true;
        this.editorUI.setBridgeWizard({
            nodeCount: selected.size,
            defaultLayer: defaultBridgeTargetLayer(this.usedLayers()),
        });
    }

    private closeBridgeWizard(): void {
        this.bridgeWizardOpen = false;
        this.editorUI?.setBridgeWizard(null);
    }

    /** "Build bridge" in the wizard dialog; the input was already checked. */
    private buildBridge(opts: BridgeWizardOptions): void {
        const selected = this.bridgeSelection();
        if (!this.editorState || selected.size < 2) {
            this.closeBridgeWizard();
            showToast('No bridge built: fewer than 2 nodes are selected now. Select them again and retry.', 'warn', 5000);
            return;
        }
        applyBridgeWizard(this.editorState, selected, opts);
        this.commitHistory('bridge-wizard');
        this.editorUI?.updateNodeSelection(this.selectedNodeId, this.editorState.centerPath);
        this.refreshSeamOverrideUI();
        this.closeBridgeWizard();
        showToast(`Bridge built (${selected.size} nodes → layer ${opts.targetLayer}${opts.addRails ? ', rails' : ''})`, 'success');
    }

    /** E63.7 — ask in the app's own dialog. No chrome means no answer, and no answer is no. */
    public askConfirm(request: ConfirmRequest): Promise<boolean> {
        return this.editorUI ? this.editorUI.askConfirm(request) : Promise.resolve(false);
    }

    /** True if a drawn stroke needs the host (Game) to rerender chunks/layer canvases. */
    public consumeRerenderRequest(): boolean {
        const r = this.rerenderRequested;
        this.rerenderRequested = false;
        return r;
    }

    private mountainsFromPath(path: { x: number; y: number }[]): TerrainFeature[] {
        return this.mountainOps.mountainsFromPath(path);
    }

    private ensureHistory(): void {
        if (!this.editorState) return;
        this.history.ensure(this.editorState.toBundle());
    }

    private commitHistory(kind: string): void {
        if (!this.editorState) return;
        this.history.commit(this.editorState.toBundle(), kind);
        this.refreshDirtyIndicator();
        this.refreshUndoButtons();
    }

    private refreshUndoButtons(): void {
        this.history.syncUI(this.editorUI);
    }

    /** Compare current updatedAt to the last-saved snapshot; toggles Save *. */
    private refreshDirtyIndicator(): void {
        this.persistence.refreshDirtyIndicator();
    }

    private computeDirty(): boolean {
        return this.persistence.computeDirty();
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
        return this.persistence.maybeForkBeforePersist();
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
        this.editorViewport.fitToView(
            { minX: minX - padX, minY: minY - padY, maxX: maxX + padX, maxY: maxY + padY },
            0,
            EDITOR_PANEL_INSETS,
        );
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
        // E40.2 — convert stored rampLength back to a 0..1 slider value
        // for display. Inverse of `halfWidth * 1.6 * fraction`.
        // Falls back to the legacy field if the bundle hasn't been
        // migrated yet.
        const halfWidth = this.editorState.defaultWidth / 2;
        const sliderBase = halfWidth * 1.6;
        const sliderValue = override?.rampLength !== undefined
            ? (sliderBase > 0 ? override.rampLength / sliderBase : 0.5)
            : (override?.rampLengthFraction ?? 0.5);
        this.editorUI.setSeamOverrideUI(
            true,
            override?.kind ?? 'portal',
            override?.launchZVelocity ?? 0,
            sliderValue,
        );
    }

    private hitTestTerrainFeature(worldX: number, worldY: number): string | null {
        return this.input.hitTestTerrainFeature(worldX, worldY);
    }

    private hitTestDecoration(worldX: number, worldY: number, radius: number = 32): string | null {
        return this.input.hitTestDecoration(worldX, worldY, radius);
    }

    private handleDecorTool(worldX: number, worldY: number): void {
        this.input.handleDecorTool(worldX, worldY);
    }

    private handleMouseMove(e: MouseEvent): void {
        this.input.handleMouseMove(e);
    }

    private updateCanvasCursor(world: { x: number; y: number }, e: MouseEvent): void {
        this.input.updateCanvasCursor(world, e);
    }

    private handleMouseUp(e: MouseEvent): void {
        this.input.handleMouseUp(e);
    }

    private handleDoubleClick(e: MouseEvent): void {
        this.input.handleDoubleClick(e);
    }

    private handlePenToolDown(x: number, y: number): void {
        this.input.handlePenToolDown(x, y);
    }

    private handlePenToolDrag(dx: number, dy: number): void {
        this.input.handlePenToolDrag(dx, dy);
    }

    private handleSelectToolDown(x: number, y: number): void {
        this.input.handleSelectToolDown(x, y);
    }

    private handleSelectToolDrag(worldX: number, worldY: number, dx: number, dy: number): void {
        this.input.handleSelectToolDrag(worldX, worldY, dx, dy);
    }

    private handleFinishTool(x: number, y: number): void {
        this.input.handleFinishTool(x, y);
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
        this.renderPipeline.render();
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
        this.renderPipeline.drawLayeredScene();
    }

    /**
     * P030 — Mountain selection halos as an authoring overlay. Painted
     * AFTER everything else in the layered scene so the dashed ring
     * stays visible regardless of what layer the user selected.
     */
    private drawMountainSelectionHalos(): void {
        this.renderPipeline.drawMountainSelectionHalos();
    }

    private drawMountainGhost(): void {
        this.renderPipeline.drawMountainGhost();
    }

    private drawPreviewHint(): void {
        this.renderPipeline.drawPreviewHint();
    }

    private drawCrossSectionDiagram(): void {
        this.renderPipeline.drawCrossSectionDiagram();
    }

    private drawDepthHUD(): void {
        this.renderPipeline.drawDepthHUD();
    }

    private drawBrushGhost(): void {
        this.renderPipeline.drawBrushGhost();
    }

    private drawMarquee(): void {
        this.renderPipeline.drawMarquee();
    }

    private drawScaleAnchorCar(worldX: number, worldY: number): void {
        this.renderPipeline.drawScaleAnchorCar(worldX, worldY);
    }

    private drawZoomHUD(): void {
        this.renderPipeline.drawZoomHUD();
    }

    private drawDecorations(): void {
        this.renderPipeline.drawDecorations();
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
        this.renderPipeline.drawGrid();
    }

    /**
     * 9.2 — draw the resampled centerline coloured per segment by the
     * source node's layer. Replaces the old single-yellow polyline so the
     * author can see layer membership flowing along the racing line.
     */
    private drawSegmentedCenterline(): void {
        this.renderPipeline.drawSegmentedCenterline();
    }


    private drawBoundsPreview(bounds: number[][], color: string): void {
        this.renderPipeline.drawBoundsPreview(bounds, color);
    }

    private drawCenterlineNodes(): void {
        this.renderPipeline.drawCenterlineNodes();
    }

    private drawFinishLine(): void {
        this.renderPipeline.drawFinishLine();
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
        this.draftAutosave.start();
        window.addEventListener('beforeunload', this.onBeforeUnload);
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
        // Keep unsaved work across a test drive; the way out clears it afterwards.
        this.draftAutosave.flush();
        this.draftAutosave.stop();
        window.removeEventListener('beforeunload', this.onBeforeUnload);
        this.pendingDraft = null;
        this.publishAfterDraft = false;
        this.publisher.close();
        this.bridgeWizardOpen = false;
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
        this.draftAutosave.resetSession();
        this.persistence.loadCustomOrEmpty(sessionTrackName);
    }

    /** E63.2 — open a track that is not stored (template, copy of a built-in); unsaved until saved. */
    public loadDraft(bundle: TrackBundle): void {
        this.draftAutosave.resetSession();
        this.persistence.loadDraft(bundle);
        // S63.10 — frame the new track; it used to open partly off-screen.
        this.fitViewToContent();
    }

    private exitSituation(bundle: TrackBundle): ExitSituation {
        return {
            dirty: this.computeDirty(),
            empty: isEmptyTrackBundle(bundle),
            stored: this.config.deps.Serializer.loadFromLocalStorage(bundle.id) !== null,
        };
    }

    /**
     * E63.5 — right after the editor opened a track: if unsaved work from an
     * earlier session is waiting for it, ask whether to restore or discard it.
     */
    public offerDraft(): void {
        const working = this.getWorkingBundle();
        if (!working || !this.editorUI) return;
        const draft = readDraft(browserDraftStorage());
        if (!draft) return;
        const serializer = this.config.deps.Serializer;
        const offer = draftForOpening({
            draft,
            openedId: working.id,
            openedStored: serializer.loadFromLocalStorage(working.id) !== null,
            storedOfDraft: serializer.loadFromLocalStorage(draft.trackId),
        });
        if (!offer) return;
        this.pendingDraft = offer;
        this.editorUI.setDraftPrompt({ trackName: offer.bundle.name, savedAt: offer.savedAt });
    }

    /**
     * S63.9 — open the publish dialog. When the restore question is still
     * open, it opens right after that is answered.
     */
    public openPublish(): void {
        if (this.pendingDraft) {
            this.publishAfterDraft = true;
            return;
        }
        void this.publisher.open();
    }

    private answerDraftPrompt(choice: 'restore' | 'discard'): void {
        const draft = this.pendingDraft;
        this.pendingDraft = null;
        this.editorUI?.setDraftPrompt(null);
        const publishNext = this.publishAfterDraft;
        this.publishAfterDraft = false;
        if (!draft) return;
        if (choice === 'discard') {
            this.draftAutosave.clear();
            if (publishNext) this.openPublish();
            return;
        }
        // The draft becomes the working copy, marked as unsaved.
        this.persistence.loadDraft(draft.bundle);
        this.fitViewToContent();
        this.selectedNodeId = null;
        this.selectedNodeIds = new Set();
        this.selectedHandle = null;
        this.rerenderRequested = true;
        if (publishNext) this.openPublish();
    }

    /** E63.5 — drop the stored draft (after a save, or when the editor is left). Never one that still waits for an answer. */
    public clearDraft(): void {
        if (this.pendingDraft) return;
        this.draftAutosave.clear();
    }

    public isDirty(): boolean {
        return this.computeDirty();
    }

    /** The track as it is in the editor right now (no normalising, no side effects). */
    public getWorkingBundle(): TrackBundle | null {
        return this.editorState ? this.editorState.toBundle() : null;
    }

    /**
     * E63.6 — the track as it is in the editor, ready to drive, built from a
     * deep copy: the editor's own state is not moved, re-derived or marked
     * changed, so coming back from a test shows exactly what was there.
     */
    public toTestBundle(): { bundle: TrackBundle; scaledMapSize: Dimensions; finishSpawn: { x: number; y: number; angle: number } | null } {
        if (!this.editorState || !this.boundsGenerator) {
            throw new Error('Editor not properly initialized');
        }
        const copy: EditorState = new this.config.deps.EditorState();
        copy.fromBundle(JSON.parse(JSON.stringify(this.editorState.toBundle())) as TrackBundle);
        copy.normalizeToMap(200);
        const result = this.boundsGenerator.generateBoundsAndCheckpoints(copy);
        copy.setDerivedBounds(result.bounds, result.checkpoints || []);
        if (result.usedWidthProfile) copy.widthProfile = result.usedWidthProfile.slice();
        const bundle = copy.toBundle();
        const s = this.config.configScale.EDITOR_TO_WORLD_SCALE;
        return {
            bundle,
            scaledMapSize: {
                width: Math.round(bundle.mapSize.width * s),
                height: Math.round(bundle.mapSize.height * s),
            },
            finishSpawn: finishSpawnFromLine(bundle.finishLine, s),
        };
    }

    /** E63.6 — open or close the exit question (save, discard, stay). */
    public setExitPrompt(open: boolean): void {
        this.editorUI?.setExitPrompt(open);
    }

    public showMessage(text: string): void {
        showToast(text, 'warn', 5000);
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

    public async rebuildFromCenterline(): Promise<void> {
        if (!this.editorState) return;
        const hasManualBounds = (this.editorState.manualBounds?.length ?? 0) > 0;
        if (hasManualBounds && !(await this.askConfirm(rebuildPrompt()))) {
            return;
        }
        if (!this.editorState) return;
        // Snapshot BEFORE clearing so Cmd+Z restores the manual bounds.
        this.commitHistory('rebuild-pre');
        this.editorState.clearManualBounds();
        this.ensureDerivedUpToDate();
        this.commitHistory('rebuild');
        showToast('Rebuilt from centerline (Cmd+Z to undo)', 'success');
    }

    /** True only when the track reached storage. */
    public saveCurrent(): boolean {
        return this.persistence.saveCurrent();
    }

    public exportCurrent(): void {
        this.persistence.exportCurrent();
    }

    public async importFile(file: File): Promise<void> {
        return this.persistence.importFile(file);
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
