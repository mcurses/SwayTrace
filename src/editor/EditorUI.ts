import { EditorState } from './EditorState';

export type EditorTool = 'pen' | 'select' | 'finish' | 'decor' | 'brush' | 'mountain';

// Hotkeys (lowercase) — F is reserved for fit-all (story 8.1).
export const TOOL_HOTKEYS: Record<EditorTool, string> = {
    pen: 'P',
    select: 'V',
    finish: 'L',
    decor: 'D',
    brush: 'R',
    mountain: 'M',
};

export interface EditorUICallbacks {
    onToolChange: (tool: EditorTool) => void;
    onWidthChange: (width: number) => void;
    onResampleChange: (n: number) => void;
    onAutoShrinkToggle: (enabled: boolean) => void;
    onNodeWidthChange: (value: number) => void;
    onNodeLayerChange: (value: number) => void;
    onSeamKindChange: (kind: 'ramp' | 'portal') => void;
    onSeamLaunchVelocityChange: (value: number) => void;
    onDeepBackgroundChange: (config: { layer: number; sprite: string; depth: number } | undefined) => void;
    onTrackNameChange: (name: string) => void;
    onPlay: () => void;
    onSave: () => void;
    onExport: () => void;
    onImport: (file: File) => void;
    onRebuildFromCenterline: () => void;
    onShowHelp: () => void;
    onUndo: () => void;
    onRedo: () => void;
    onMountainSettingsChange: (settings: MountainSettings) => void;
    // 15.5 — edits to a non-empty set of *selected* mountains (single or
    // bulk). The EditorManager applies the change to every selected
    // mountain and commits one history entry per edit.
    onSelectedMountainsEdit: (field: 'baseLayer' | 'peakLayer' | 'baseRadius' | 'seed', value: number) => void;
}

export interface MountainSettings {
    baseLayer: number;
    peakLayer: number;
    baseRadius: number;
    spacing: number;
}

export interface SelectedMountainStats {
    count: number;
    baseLayer: number | null;  // null = values differ across selection
    peakLayer: number | null;
    baseRadius: number | null;
    seed: number | null;
}

export class EditorUI {
    private container: HTMLElement;
    private callbacks: EditorUICallbacks;
    private currentTool: EditorTool = 'select';

    constructor(callbacks: EditorUICallbacks) {
        this.callbacks = callbacks;
        this.injectStyles();
        this.createUI();
    }

    private injectStyles(): void {
        if (document.querySelector('style[data-editor-styles]')) {
            return;
        }

        const style = document.createElement('style');
        style.setAttribute('data-editor-styles', 'true');
        style.textContent = `
            .editor-toolbar {
                position: fixed;
                top: 10px;
                left: 10px;
                display: flex;
                flex-direction: column;
                gap: 8px;
                background: rgba(0, 0, 0, 0.8);
                padding: 12px;
                border-radius: 8px;
                backdrop-filter: blur(4px);
                z-index: 1000;
                font-family: monospace;
                font-size: 12px;
                color: #e0e0e0;
                min-width: 200px;
            }
            
            .editor-toolbar-section {
                display: flex;
                flex-direction: column;
                gap: 4px;
                border-bottom: 1px solid rgba(255, 255, 255, 0.1);
                padding-bottom: 8px;
                margin-bottom: 4px;
            }
            
            .editor-toolbar-section:last-child {
                border-bottom: none;
                margin-bottom: 0;
                padding-bottom: 0;
            }
            
            .editor-toolbar-row {
                display: flex;
                gap: 4px;
                align-items: center;
            }
            
            .editor-tool-btn {
                background: rgba(40, 40, 40, 0.8);
                border: 1px solid rgba(255, 255, 255, 0.2);
                border-radius: 4px;
                color: #e0e0e0;
                padding: 6px 12px;
                cursor: pointer;
                font-size: 11px;
                font-family: monospace;
                transition: all 0.2s;
                flex: 1;
            }
            
            .editor-tool-btn:hover {
                background: rgba(60, 60, 60, 0.9);
                border-color: rgba(255, 255, 255, 0.4);
            }
            
            .editor-tool-btn.active {
                background: rgba(0, 120, 255, 0.95);
                border: 2px solid rgba(140, 200, 255, 1);
                color: white;
                font-weight: bold;
            }
            .editor-tool-btn .hotkey-hint {
                opacity: 0.55;
                font-size: 9px;
                margin-left: 4px;
            }
            
            .editor-control {
                display: flex;
                align-items: center;
                gap: 8px;
            }
            
            .editor-control label {
                min-width: 60px;
                font-size: 11px;
            }
            
            .editor-control input[type="range"] {
                flex: 1;
                height: 4px;
                background: rgba(255, 255, 255, 0.2);
                border-radius: 2px;
                outline: none;
                -webkit-appearance: none;
            }
            
            .editor-control input[type="range"]::-webkit-slider-thumb {
                -webkit-appearance: none;
                width: 12px;
                height: 12px;
                background: #0078ff;
                border-radius: 50%;
                cursor: pointer;
            }
            
            .editor-control input[type="number"] {
                width: 60px;
                background: rgba(20, 20, 20, 0.8);
                border: 1px solid rgba(255, 255, 255, 0.2);
                border-radius: 3px;
                color: #e0e0e0;
                padding: 2px 6px;
                font-size: 11px;
                font-family: monospace;
            }
            
            .editor-control input[type="text"] {
                width: 140px;
                background: rgba(20, 20, 20, 0.8);
                border: 1px solid rgba(255, 255, 255, 0.2);
                border-radius: 3px;
                color: #e0e0e0;
                padding: 2px 6px;
                font-size: 11px;
                font-family: monospace;
            }
            
            .editor-action-btn {
                background: rgba(0, 120, 255, 0.8);
                border: 1px solid rgba(0, 120, 255, 1);
                border-radius: 4px;
                color: white;
                padding: 6px 12px;
                cursor: pointer;
                font-size: 11px;
                font-family: monospace;
                transition: all 0.2s;
                text-align: center;
                flex: 1;
            }
            .editor-toolbar-collapsible > summary {
                cursor: pointer;
                font-size: 11px;
                color: #ccc;
                padding: 2px 0;
                list-style: none;
                user-select: none;
            }
            .editor-toolbar-collapsible > summary::before {
                content: '▸ ';
                display: inline-block;
                font-size: 10px;
                opacity: 0.7;
                transition: transform 100ms;
            }
            .editor-toolbar-collapsible[open] > summary::before {
                content: '▾ ';
            }
            .editor-toolbar-collapsible > *:not(summary) {
                margin-top: 6px;
            }
            #editor-save-btn.dirty {
                background: rgba(220, 145, 0, 0.9);
                border-color: rgba(255, 175, 30, 1);
            }
            #editor-save-btn.dirty::after {
                content: ' *';
            }
            
            .editor-action-btn:hover {
                background: rgba(0, 140, 255, 0.9);
            }
            
            .editor-action-btn.danger {
                background: rgba(255, 60, 60, 0.8);
                border-color: rgba(255, 60, 60, 1);
            }
            
            .editor-action-btn.danger:hover {
                background: rgba(255, 80, 80, 0.9);
            }

            .editor-action-btn:disabled {
                opacity: 0.35;
                cursor: default;
                background: rgba(0, 120, 200, 0.35);
            }
            .editor-action-btn:disabled:hover {
                background: rgba(0, 120, 200, 0.35);
            }
            
            .editor-file-input {
                display: none;
            }
            
            .editor-tooltip {
                position: fixed;
                background: rgba(0, 0, 0, 0.9);
                color: white;
                padding: 4px 8px;
                border-radius: 4px;
                font-size: 11px;
                font-family: monospace;
                pointer-events: none;
                z-index: 1001;
                white-space: nowrap;
            }
        `;
        document.head.appendChild(style);
    }

    private createUI(): void {
        this.container = document.createElement('div');
        this.container.className = 'editor-toolbar';

        // Tools — single row, 5 compact buttons. Full hotkey list lives in
        // the ? Hotkeys modal; tool buttons keep their per-key hint only.
        const toolsSection = document.createElement('div');
        toolsSection.className = 'editor-toolbar-section';
        const toolsRow = document.createElement('div');
        toolsRow.className = 'editor-toolbar-row';
        toolsRow.appendChild(this.createToolButton('pen', 'Pen'));
        toolsRow.appendChild(this.createToolButton('select', 'Select'));
        toolsRow.appendChild(this.createToolButton('finish', 'Finish'));
        toolsRow.appendChild(this.createToolButton('decor', 'Decor'));
        toolsRow.appendChild(this.createToolButton('brush', 'Brush'));
        toolsRow.appendChild(this.createToolButton('mountain', 'Mtn'));
        toolsSection.appendChild(toolsRow);
        
        // E15 — Mountain brush settings. Hidden unless the Mountain tool is
        // active. Shown above Track settings since it's per-tool, not global.
        const mountainSection = document.createElement('div');
        mountainSection.className = 'editor-toolbar-section';
        mountainSection.id = 'editor-mountain-section';
        mountainSection.style.display = 'none';
        const mountainHeader = document.createElement('div');
        mountainHeader.style.cssText = 'font-size:11px;color:#ffcf66;font-weight:bold;';
        mountainHeader.textContent = 'Mountain brush';
        mountainSection.appendChild(mountainHeader);

        // E15 — defaults at base=0 / peak=+10. Under perspective parallax
        // (H=20), peak ring at L=+10 renders at 2× scale (dramatic mountain
        // top reaching UP toward the drone-camera); base ring at L=0 sits
        // at the track plane. Mountains protrude UP, background scenery
        // sinks DOWN (negative layers).
        const mountainSettings: MountainSettings = { baseLayer: 0, peakLayer: 10, baseRadius: 240, spacing: 280 };
        const fireMountain = () => this.callbacks.onMountainSettingsChange({ ...mountainSettings });

        const mtnBaseLayer = this.createNumberControl('Base layer', -100, 10, mountainSettings.baseLayer, (v) => {
            mountainSettings.baseLayer = v;
            fireMountain();
        });
        const mtnPeakLayer = this.createNumberControl('Peak layer', -100, 10, mountainSettings.peakLayer, (v) => {
            mountainSettings.peakLayer = v;
            fireMountain();
        });
        const mtnRadius = this.createSliderControl('Base radius', 40, 800, mountainSettings.baseRadius, (v) => {
            mountainSettings.baseRadius = v;
            fireMountain();
        }, 10);
        const mtnSpacing = this.createSliderControl('Spacing', 60, 800, mountainSettings.spacing, (v) => {
            mountainSettings.spacing = v;
            fireMountain();
        }, 10);
        mountainSection.appendChild(mtnBaseLayer);
        mountainSection.appendChild(mtnPeakLayer);
        mountainSection.appendChild(mtnRadius);
        mountainSection.appendChild(mtnSpacing);

        // 15.5 — selected-mountain stats panel. Visible whenever ≥1
        // mountain is selected in the V tool (independent of which tool
        // is currently active so the user can edit + switch). Inputs map
        // 1:1 onto TerrainFeature fields. Empty value ⇒ mixed across
        // selection; typing a number writes it to all selected mountains.
        const mtnEditSection = document.createElement('div');
        mtnEditSection.className = 'editor-toolbar-section';
        mtnEditSection.id = 'editor-mountain-edit-section';
        mtnEditSection.style.display = 'none';
        const mtnEditHeader = document.createElement('div');
        mtnEditHeader.style.cssText = 'font-size:11px;color:#ffcf66;font-weight:bold;';
        mtnEditHeader.id = 'editor-mountain-edit-header';
        mtnEditHeader.textContent = 'Selected mountain';
        mtnEditSection.appendChild(mtnEditHeader);
        const mkMtnNumber = (
            id: string, label: string, min: number, max: number, step: number,
            field: 'baseLayer' | 'peakLayer' | 'baseRadius' | 'seed',
        ): HTMLElement => {
            const wrap = document.createElement('div');
            wrap.className = 'editor-control';
            wrap.id = id;
            const lab = document.createElement('label');
            lab.textContent = label;
            const input = document.createElement('input');
            input.type = 'number';
            input.min = min.toString();
            input.max = max.toString();
            input.step = step.toString();
            input.placeholder = '—';
            input.addEventListener('change', () => {
                if (input.value === '') return;
                const v = Math.max(min, Math.min(max, parseFloat(input.value)));
                input.value = v.toString();
                this.callbacks.onSelectedMountainsEdit(field, v);
            });
            wrap.appendChild(lab);
            wrap.appendChild(input);
            return wrap;
        };
        mtnEditSection.appendChild(mkMtnNumber('mtn-edit-base-layer', 'Base layer', -100, 10, 1, 'baseLayer'));
        mtnEditSection.appendChild(mkMtnNumber('mtn-edit-peak-layer', 'Peak layer', -100, 10, 1, 'peakLayer'));
        mtnEditSection.appendChild(mkMtnNumber('mtn-edit-radius', 'Base radius', 20, 2000, 10, 'baseRadius'));
        mtnEditSection.appendChild(mkMtnNumber('mtn-edit-seed', 'Seed', 0, 2147483647, 1, 'seed'));

        // Track settings — collapsible. Width/Resample/Auto-Shrink/Deep BG
        // are rarely touched after authoring starts, so they live in a
        // <details> that the user can close to declutter.
        const controlsSection = document.createElement('details');
        controlsSection.className = 'editor-toolbar-section editor-toolbar-collapsible';
        const controlsSummary = document.createElement('summary');
        controlsSummary.textContent = 'Track settings';
        controlsSection.appendChild(controlsSummary);

        const widthControl = this.createSliderControl('Width', 50, 600, 120, (value) => {
            this.callbacks.onWidthChange(value);
        });
        const resampleControl = this.createNumberControl('Resample N', 64, 2048, 256, (value) => {
            this.callbacks.onResampleChange(value);
        });
        const autoShrinkControl = this.createCheckboxControl('Auto-Shrink', true, (enabled) => {
            this.callbacks.onAutoShrinkToggle(enabled);
        });
        controlsSection.appendChild(widthControl);
        controlsSection.appendChild(resampleControl);
        controlsSection.appendChild(autoShrinkControl);
        
        // Node controls section — hidden by default; updateNodeSelection
        // toggles `display` when a node becomes (de)selected.
        const nodeSection = document.createElement('div');
        nodeSection.className = 'editor-toolbar-section';
        nodeSection.id = 'editor-node-section';
        nodeSection.style.display = 'none';
        
        const nodeTypeLabel = document.createElement('div');
        nodeTypeLabel.style.fontSize = '11px';
        nodeTypeLabel.style.color = '#ccc';
        nodeTypeLabel.textContent = 'Node: None selected';
        nodeTypeLabel.id = 'node-type-label';
        
        const nodeWidthControl = this.createSliderControl('Node Width', 0.2, 3.0, 1.0, (value) => {
            this.callbacks.onNodeWidthChange(value);
        }, 0.05);
        nodeWidthControl.id = 'node-width-control';
        this.setNodeWidthControlEnabled(false);

        const nodeLayerControl = this.createNumberControl('Node Layer', -100, 10, 0, (value) => {
            this.callbacks.onNodeLayerChange(value);
        });
        nodeLayerControl.id = 'node-layer-control';
        this.setNodeLayerControlEnabled(false);

        const seamSection = document.createElement('div');
        seamSection.id = 'seam-override-section';
        seamSection.style.display = 'none';
        seamSection.style.borderTop = '1px solid #444';
        seamSection.style.marginTop = '6px';
        seamSection.style.paddingTop = '6px';

        const seamLabel = document.createElement('div');
        seamLabel.style.fontSize = '11px';
        seamLabel.style.color = '#ffcf66';
        seamLabel.textContent = 'Seam (layer-change) overrides:';
        seamSection.appendChild(seamLabel);

        const seamKindRow = document.createElement('div');
        seamKindRow.style.display = 'flex';
        seamKindRow.style.alignItems = 'center';
        seamKindRow.style.gap = '6px';
        seamKindRow.style.marginTop = '4px';
        const seamKindLabel = document.createElement('label');
        seamKindLabel.textContent = 'Kind';
        seamKindLabel.style.fontSize = '11px';
        seamKindLabel.style.color = '#ccc';
        const seamKindSelect = document.createElement('select');
        seamKindSelect.id = 'seam-kind-select';
        for (const opt of ['portal', 'ramp']) {
            const o = document.createElement('option');
            o.value = opt;
            o.textContent = opt;
            seamKindSelect.appendChild(o);
        }
        seamKindSelect.addEventListener('change', () => {
            this.callbacks.onSeamKindChange(seamKindSelect.value as 'ramp' | 'portal');
        });
        seamKindRow.appendChild(seamKindLabel);
        seamKindRow.appendChild(seamKindSelect);
        seamSection.appendChild(seamKindRow);

        const seamVelControl = this.createSliderControl('Launch ZVel', 0, 2000, 0, (value) => {
            this.callbacks.onSeamLaunchVelocityChange(value);
        }, 50);
        seamVelControl.id = 'seam-launch-velocity-control';
        seamSection.appendChild(seamVelControl);

        // Inline hint text removed (now lives in the "? Hotkeys" modal).
        nodeSection.appendChild(nodeTypeLabel);
        nodeSection.appendChild(nodeWidthControl);
        nodeSection.appendChild(nodeLayerControl);
        nodeSection.appendChild(seamSection);
        
        // Track section
        const trackSection = document.createElement('div');
        trackSection.className = 'editor-toolbar-section';
        
        const trackNameControl = this.createTextControl('Track Name', 'Custom Track', (name) => {
            this.callbacks.onTrackNameChange(name);
        });

        trackSection.appendChild(trackNameControl);

        // E07.7: deep parallax controls — moved into the collapsible Track
        // Settings section below.
        const deepBgRow = document.createElement('div');
        deepBgRow.style.marginTop = '8px';
        deepBgRow.style.paddingTop = '8px';
        deepBgRow.style.borderTop = '1px solid rgba(255,255,255,0.08)';

        const deepBgLabel = document.createElement('label');
        deepBgLabel.style.display = 'flex';
        deepBgLabel.style.gap = '6px';
        deepBgLabel.style.alignItems = 'center';
        deepBgLabel.style.fontSize = '11px';
        deepBgLabel.style.color = '#ccc';
        const deepBgCheckbox = document.createElement('input');
        deepBgCheckbox.type = 'checkbox';
        deepBgCheckbox.id = 'deep-bg-enable';
        deepBgLabel.appendChild(deepBgCheckbox);
        deepBgLabel.append('Deep BG when on layer ');
        const deepBgLayer = document.createElement('input');
        deepBgLayer.type = 'number';
        deepBgLayer.id = 'deep-bg-layer';
        deepBgLayer.value = '1';
        deepBgLayer.min = '0';
        deepBgLayer.max = '5';
        deepBgLayer.style.width = '40px';
        deepBgLabel.appendChild(deepBgLayer);
        deepBgRow.appendChild(deepBgLabel);

        const deepBgSpriteRow = document.createElement('div');
        deepBgSpriteRow.style.fontSize = '11px';
        deepBgSpriteRow.style.color = '#ccc';
        deepBgSpriteRow.style.marginTop = '4px';
        const deepBgSprite = document.createElement('input');
        deepBgSprite.type = 'text';
        deepBgSprite.id = 'deep-bg-sprite';
        deepBgSprite.value = 'assets/decor/parallax/chasm.svg';
        deepBgSprite.style.width = '180px';
        deepBgSpriteRow.append('Sprite: ');
        deepBgSpriteRow.appendChild(deepBgSprite);
        deepBgRow.appendChild(deepBgSpriteRow);

        const deepBgDepthRow = document.createElement('div');
        deepBgDepthRow.style.fontSize = '11px';
        deepBgDepthRow.style.color = '#ccc';
        deepBgDepthRow.style.marginTop = '4px';
        const deepBgDepth = document.createElement('input');
        deepBgDepth.type = 'number';
        deepBgDepth.id = 'deep-bg-depth';
        deepBgDepth.value = '0.3';
        deepBgDepth.min = '0';
        deepBgDepth.max = '1';
        deepBgDepth.step = '0.05';
        deepBgDepth.style.width = '60px';
        deepBgDepthRow.append('Depth (0=locked, 1=normal): ');
        deepBgDepthRow.appendChild(deepBgDepth);
        deepBgRow.appendChild(deepBgDepthRow);

        const fireDeepBg = () => {
            if (!deepBgCheckbox.checked) {
                this.callbacks.onDeepBackgroundChange(undefined);
                return;
            }
            this.callbacks.onDeepBackgroundChange({
                layer: Number(deepBgLayer.value) || 1,
                sprite: deepBgSprite.value || 'assets/decor/parallax/chasm.svg',
                depth: Number(deepBgDepth.value) || 0.3,
            });
        };
        deepBgCheckbox.addEventListener('change', fireDeepBg);
        deepBgLayer.addEventListener('change', fireDeepBg);
        deepBgSprite.addEventListener('change', fireDeepBg);
        deepBgDepth.addEventListener('change', fireDeepBg);

        // Deep BG lives inside the collapsible Track Settings now (rare to touch).
        controlsSection.appendChild(deepBgRow);

        // Actions section
        const actionsSection = document.createElement('div');
        actionsSection.className = 'editor-toolbar-section';
        
        const primaryRow = document.createElement('div');
        primaryRow.className = 'editor-toolbar-row';
        const playBtn = this.createActionButton('▶ Play', () => this.callbacks.onPlay());
        const saveBtn = this.createActionButton('Save', () => this.callbacks.onSave());
        saveBtn.id = 'editor-save-btn';
        // 15.5 — compact Undo/Redo. Disabled state mirrors history.canUndo/Redo.
        const undoBtn = this.createActionButton('↶', () => this.callbacks.onUndo());
        undoBtn.id = 'editor-undo-btn';
        undoBtn.title = 'Undo (Cmd+Z)';
        undoBtn.style.minWidth = '32px';
        (undoBtn as HTMLButtonElement).disabled = true;
        const redoBtn = this.createActionButton('↷', () => this.callbacks.onRedo());
        redoBtn.id = 'editor-redo-btn';
        redoBtn.title = 'Redo (Cmd+Shift+Z)';
        redoBtn.style.minWidth = '32px';
        (redoBtn as HTMLButtonElement).disabled = true;
        primaryRow.appendChild(playBtn);
        primaryRow.appendChild(saveBtn);
        primaryRow.appendChild(undoBtn);
        primaryRow.appendChild(redoBtn);

        const fileRow = document.createElement('div');
        fileRow.className = 'editor-toolbar-row';
        const exportBtn = this.createActionButton('Export', () => this.callbacks.onExport());
        const importBtn = this.createActionButton('Import', () => this.triggerImport());
        fileRow.appendChild(exportBtn);
        fileRow.appendChild(importBtn);

        const tertiaryRow = document.createElement('div');
        tertiaryRow.className = 'editor-toolbar-row';
        const helpBtn = this.createActionButton('? Hotkeys', () => this.callbacks.onShowHelp());
        helpBtn.title = 'Show keyboard shortcuts';
        const rebuildBtn = this.createActionButton('Rebuild', () => this.callbacks.onRebuildFromCenterline(), 'danger');
        rebuildBtn.title = 'Discard manual bounds & rebuild from centerline (Cmd+Z to undo)';
        tertiaryRow.appendChild(helpBtn);
        tertiaryRow.appendChild(rebuildBtn);

        actionsSection.appendChild(primaryRow);
        actionsSection.appendChild(fileRow);
        actionsSection.appendChild(tertiaryRow);
        
        // File input for import
        const fileInput = document.createElement('input');
        fileInput.type = 'file';
        fileInput.accept = '.json';
        fileInput.className = 'editor-file-input';
        fileInput.addEventListener('change', (e) => {
            const file = (e.target as HTMLInputElement).files?.[0];
            if (file) {
                this.callbacks.onImport(file);
            }
        });
        
        this.container.appendChild(toolsSection);
        this.container.appendChild(mountainSection);
        this.container.appendChild(mtnEditSection);
        this.container.appendChild(controlsSection);
        this.container.appendChild(nodeSection);
        this.container.appendChild(trackSection);
        this.container.appendChild(actionsSection);
        this.container.appendChild(fileInput);
        
        document.body.appendChild(this.container);
    }

    private createToolButton(tool: EditorTool, label: string): HTMLElement {
        const btn = document.createElement('button');
        btn.className = 'editor-tool-btn';
        btn.dataset.tool = tool;
        const key = TOOL_HOTKEYS[tool];
        btn.innerHTML = `${label}<span class="hotkey-hint">(${key})</span>`;
        btn.title = `${label} — press ${key}`;
        btn.addEventListener('click', () => {
            this.setActiveTool(tool);
            this.callbacks.onToolChange(tool);
        });
        if (tool === this.currentTool) {
            btn.classList.add('active');
        }
        return btn;
    }

    private createSliderControl(label: string, min: number, max: number, defaultValue: number, onChange: (value: number) => void, step?: number): HTMLElement {
        const control = document.createElement('div');
        control.className = 'editor-control';
        
        const labelEl = document.createElement('label');
        labelEl.textContent = label;
        
        const slider = document.createElement('input');
        slider.type = 'range';
        slider.min = min.toString();
        slider.max = max.toString();
        slider.value = defaultValue.toString();
        if (step) {
            slider.step = step.toString();
        }
        
        const valueEl = document.createElement('span');
        valueEl.textContent = step ? defaultValue.toFixed(2) : defaultValue.toString();
        valueEl.style.minWidth = '40px';
        valueEl.style.textAlign = 'right';
        
        slider.addEventListener('input', () => {
            const value = step ? parseFloat(slider.value) : parseInt(slider.value);
            valueEl.textContent = step ? value.toFixed(2) : value.toString();
            onChange(value);
        });
        
        control.appendChild(labelEl);
        control.appendChild(slider);
        control.appendChild(valueEl);
        
        return control;
    }

    private createNumberControl(label: string, min: number, max: number, defaultValue: number, onChange: (value: number) => void): HTMLElement {
        const control = document.createElement('div');
        control.className = 'editor-control';
        
        const labelEl = document.createElement('label');
        labelEl.textContent = label;
        
        const input = document.createElement('input');
        input.type = 'number';
        input.min = min.toString();
        input.max = max.toString();
        input.value = defaultValue.toString();
        
        input.addEventListener('change', () => {
            const value = Math.max(min, Math.min(max, parseInt(input.value) || defaultValue));
            input.value = value.toString();
            onChange(value);
        });
        
        control.appendChild(labelEl);
        control.appendChild(input);
        
        return control;
    }

    private createCheckboxControl(label: string, defaultValue: boolean, onChange: (enabled: boolean) => void): HTMLElement {
        const control = document.createElement('div');
        control.className = 'editor-control';
        
        const labelEl = document.createElement('label');
        labelEl.textContent = label;
        
        const checkbox = document.createElement('input');
        checkbox.type = 'checkbox';
        checkbox.checked = defaultValue;
        
        checkbox.addEventListener('change', () => {
            onChange(checkbox.checked);
        });
        
        control.appendChild(labelEl);
        control.appendChild(checkbox);
        
        return control;
    }

    private createTextControl(label: string, defaultValue: string, onChange: (value: string) => void): HTMLElement {
        const control = document.createElement('div');
        control.className = 'editor-control';
        
        const labelEl = document.createElement('label');
        labelEl.textContent = label;
        
        const input = document.createElement('input');
        input.type = 'text';
        input.value = defaultValue;
        input.id = 'track-name-input';
        
        input.addEventListener('input', () => {
            onChange(input.value);
        });
        
        control.appendChild(labelEl);
        control.appendChild(input);
        
        return control;
    }

    private createActionButton(label: string, onClick: () => void, variant?: 'danger'): HTMLElement {
        const btn = document.createElement('button');
        btn.className = 'editor-action-btn';
        if (variant) {
            btn.classList.add(variant);
        }
        btn.textContent = label;
        btn.addEventListener('click', onClick);
        return btn;
    }

    private triggerImport(): void {
        const fileInput = this.container.querySelector('.editor-file-input') as HTMLInputElement;
        fileInput.click();
    }

    public setActiveTool(tool: EditorTool): void {
        this.currentTool = tool;
        const buttons = this.container.querySelectorAll<HTMLElement>('.editor-tool-btn');
        buttons.forEach((btn) => {
            if (btn.dataset.tool === tool) {
                btn.classList.add('active');
            } else {
                btn.classList.remove('active');
            }
        });
        // Show the mountain settings panel only while the Mountain tool is active.
        const mtnSection = this.container.querySelector('#editor-mountain-section') as HTMLElement | null;
        if (mtnSection) mtnSection.style.display = tool === 'mountain' ? 'flex' : 'none';
    }

    public updateValues(state: EditorState): void {
        // Update slider values
        const widthSlider = this.container.querySelector('input[type="range"]') as HTMLInputElement;
        const widthValue = this.container.querySelector('.editor-control span') as HTMLElement;
        if (widthSlider && widthValue) {
            widthSlider.value = state.defaultWidth.toString();
            widthValue.textContent = state.defaultWidth.toString();
        }
        
        const resampleInput = this.container.querySelector('input[type="number"]') as HTMLInputElement;
        if (resampleInput) {
            resampleInput.value = state.resampleN.toString();
        }
        
        const autoShrinkCheckbox = this.container.querySelector('input[type="checkbox"]') as HTMLInputElement;
        if (autoShrinkCheckbox) {
            autoShrinkCheckbox.checked = state.applyAutoShrink;
        }
        
        const trackNameInput = this.container.querySelector('#track-name-input') as HTMLInputElement;
        if (trackNameInput) {
            trackNameInput.value = state.trackName;
        }
    }

    // 15.5 — render the selected-mountain stats panel for the given
    // aggregate. `null` ⇒ hide. A mixed value (different across the
    // selection) is shown as a blank input with an em-dash placeholder.
    public updateMountainSelection(stats: SelectedMountainStats | null): void {
        const section = this.container.querySelector('#editor-mountain-edit-section') as HTMLElement | null;
        if (!section) return;
        if (!stats || stats.count === 0) {
            section.style.display = 'none';
            return;
        }
        section.style.display = 'flex';
        const header = section.querySelector('#editor-mountain-edit-header') as HTMLElement | null;
        if (header) {
            header.textContent = stats.count === 1
                ? 'Selected mountain'
                : `${stats.count} mountains selected`;
        }
        const fields: Array<['#mtn-edit-base-layer', number | null]
            | ['#mtn-edit-peak-layer', number | null]
            | ['#mtn-edit-radius', number | null]
            | ['#mtn-edit-seed', number | null]> = [
            ['#mtn-edit-base-layer', stats.baseLayer],
            ['#mtn-edit-peak-layer', stats.peakLayer],
            ['#mtn-edit-radius', stats.baseRadius],
            ['#mtn-edit-seed', stats.seed],
        ];
        for (const [sel, v] of fields) {
            const input = section.querySelector(`${sel} input`) as HTMLInputElement | null;
            if (!input) continue;
            // Skip writes while the user is typing in this field — would
            // overwrite their in-progress edit on every render tick.
            if (document.activeElement === input) continue;
            input.value = v === null ? '' : v.toString();
        }
    }

    public updateNodeSelection(selectedNodeId: string | null, nodes: any[]): void {
        const section = this.container.querySelector('#editor-node-section') as HTMLElement | null;
        const label = this.container.querySelector('#node-type-label') as HTMLElement;
        if (!label) return;

        if (!selectedNodeId) {
            if (section) section.style.display = 'none';
            return;
        }

        const node = nodes.find(n => n.id === selectedNodeId);
        if (section) section.style.display = node ? 'flex' : 'none';
        if (node) {
            const typeText = node.type === 'smooth' ? 'Smooth' : 'Corner';
            const hasHandles = !!(node.handleIn || node.handleOut);
            label.textContent = `Node: ${typeText}${hasHandles ? ' (has handles)' : ''}`;
            this.setNodeWidthControlEnabled(true);
            this.setNodeWidthControlValue(node.widthScale ?? 1.0);
            this.setNodeLayerControlEnabled(true);
            this.setNodeLayerControlValue(node.layer ?? 0);
        } else {
            this.setNodeWidthControlEnabled(false);
            this.setNodeLayerControlEnabled(false);
            this.setSeamOverrideUI(false);
        }
    }

    /** Toggle the Save button's "dirty" indicator (orange + trailing *). */
    public setSaveDirty(dirty: boolean): void {
        const btn = this.container.querySelector('#editor-save-btn') as HTMLElement | null;
        if (!btn) return;
        btn.classList.toggle('dirty', dirty);
        btn.title = dirty ? 'Unsaved changes — click to save' : 'No unsaved changes';
    }

    /** Reflect history state on the undo/redo buttons (disabled when stack empty). */
    public setUndoState(canUndo: boolean, canRedo: boolean): void {
        const undo = this.container.querySelector('#editor-undo-btn') as HTMLButtonElement | null;
        const redo = this.container.querySelector('#editor-redo-btn') as HTMLButtonElement | null;
        if (undo) undo.disabled = !canUndo;
        if (redo) redo.disabled = !canRedo;
    }

    public setNodeLayerControlEnabled(enabled: boolean): void {
        const control = this.container.querySelector('#node-layer-control') as HTMLElement;
        if (control) {
            const input = control.querySelector('input[type="number"]') as HTMLInputElement;
            if (input) {
                input.disabled = !enabled;
                control.style.opacity = enabled ? '1' : '0.5';
            }
        }
    }

    public setNodeLayerControlValue(value: number): void {
        const control = this.container.querySelector('#node-layer-control') as HTMLElement;
        if (control) {
            const input = control.querySelector('input[type="number"]') as HTMLInputElement;
            if (input) input.value = String(value);
        }
    }

    public setSeamOverrideUI(visible: boolean, kind?: 'ramp' | 'portal', launchZVelocity?: number): void {
        const section = this.container.querySelector('#seam-override-section') as HTMLElement | null;
        if (!section) return;
        section.style.display = visible ? 'block' : 'none';
        if (!visible) return;
        const kindSel = this.container.querySelector('#seam-kind-select') as HTMLSelectElement | null;
        if (kindSel) kindSel.value = kind ?? 'portal';
        const velControl = this.container.querySelector('#seam-launch-velocity-control') as HTMLElement | null;
        if (velControl) {
            const slider = velControl.querySelector('input[type="range"]') as HTMLInputElement;
            const valueEl = velControl.querySelector('span') as HTMLElement;
            if (slider) slider.value = String(launchZVelocity ?? 0);
            if (valueEl) valueEl.textContent = String(launchZVelocity ?? 0);
        }
    }

    public show(): void {
        if (this.container) {
            this.container.style.display = 'flex';
        }
    }

    public hide(): void {
        if (this.container) {
            this.container.style.display = 'none';
        }
    }

    public setNodeWidthControlEnabled(enabled: boolean): void {
        const control = this.container.querySelector('#node-width-control') as HTMLElement;
        if (control) {
            const slider = control.querySelector('input[type="range"]') as HTMLInputElement;
            const label = control.querySelector('label') as HTMLElement;
            if (slider && label) {
                slider.disabled = !enabled;
                control.style.opacity = enabled ? '1' : '0.5';
            }
        }
    }

    public setNodeWidthControlValue(value: number): void {
        const control = this.container.querySelector('#node-width-control') as HTMLElement;
        if (control) {
            const slider = control.querySelector('input[type="range"]') as HTMLInputElement;
            const valueEl = control.querySelector('span') as HTMLElement;
            if (slider && valueEl) {
                slider.value = value.toString();
                valueEl.textContent = value.toFixed(2);
            }
        }
    }

    public destroy(): void {
        if (this.container && this.container.parentNode) {
            this.container.parentNode.removeChild(this.container);
        }
    }
}
