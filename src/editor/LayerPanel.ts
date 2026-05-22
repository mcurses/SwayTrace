import { layerSwatch } from './layerPalette';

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

/**
 * 9.1 — right-side per-layer control panel. Owns its own DOM; the editor
 * just calls `setLayers(layers, bundleId)` whenever the set of layers
 * in use changes, and reads `getEffectiveState(layer)` during render.
 */
export class LayerPanel {
    private container: HTMLElement;
    private states: Map<number, LayerVisualState> = new Map();
    private currentLayers: number[] = [];
    private bundleId: string | null = null;
    private onChange: () => void;

    constructor(parent: HTMLElement, onChange: () => void) {
        this.onChange = onChange;
        this.container = document.createElement('div');
        this.container.className = 'editor-layer-panel';
        this.container.style.cssText = [
            'position: fixed', 'top: 10px', 'right: 10px',
            'width: 220px', 'padding: 8px',
            'background: rgba(20,20,20,0.92)',
            'border: 1px solid rgba(255,255,255,0.15)',
            'border-radius: 6px', 'color: #e0e0e0',
            'font-family: monospace', 'font-size: 11px',
            'z-index: 1000',
        ].join(';');
        parent.appendChild(this.container);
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
        this.render();
    }

    getEffectiveState(layer: number): LayerVisualState {
        return effectiveLayerState(layer, this.states);
    }

    setVisibility(visible: boolean): void {
        this.container.style.display = visible ? 'block' : 'none';
    }

    destroy(): void {
        this.container.remove();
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
            this.states = new Map(Object.entries(parsed).map(([k, v]) => [Number(k), { ...DEFAULT_LAYER_STATE, ...v }]));
        } catch {
            this.states = new Map();
        }
    }

    private saveToStorage(): void {
        try {
            const obj: Record<string, LayerVisualState> = {};
            for (const [k, v] of this.states) obj[String(k)] = v;
            localStorage.setItem(this.storageKey(), JSON.stringify(obj));
        } catch {}
    }

    private render(): void {
        this.container.innerHTML = '';
        const header = document.createElement('div');
        header.textContent = 'Layers';
        header.style.cssText = 'font-weight: bold; color: #ffcf66; margin-bottom: 6px;';
        this.container.appendChild(header);
        for (const layer of this.currentLayers) {
            this.container.appendChild(this.renderRow(layer));
        }
    }

    private renderRow(layer: number): HTMLElement {
        const state = this.states.get(layer) ?? { ...DEFAULT_LAYER_STATE };
        const row = document.createElement('div');
        row.style.cssText = 'display: flex; align-items: center; gap: 4px; margin-bottom: 4px;';

        const swatch = document.createElement('span');
        swatch.style.cssText = `display: inline-block; width: 12px; height: 12px; border-radius: 2px; background: ${layerSwatch(layer)};`;
        row.appendChild(swatch);

        const label = document.createElement('span');
        label.textContent = `L${layer}`;
        label.style.cssText = 'width: 22px;';
        row.appendChild(label);

        const eye = this.makeToggleBtn(state.visible ? '👁' : '🚫', `${state.visible ? 'Hide' : 'Show'} layer`, () => {
            const cur = this.states.get(layer) ?? { ...DEFAULT_LAYER_STATE };
            this.states.set(layer, { ...cur, visible: !cur.visible });
            this.saveToStorage();
            this.render();
            this.onChange();
        });
        row.appendChild(eye);

        const lock = this.makeToggleBtn(state.locked ? '🔒' : '🔓', `${state.locked ? 'Unlock' : 'Lock'} layer`, () => {
            const cur = this.states.get(layer) ?? { ...DEFAULT_LAYER_STATE };
            this.states.set(layer, { ...cur, locked: !cur.locked });
            this.saveToStorage();
            this.render();
            this.onChange();
        });
        row.appendChild(lock);

        const solo = this.makeToggleBtn(state.soloed ? 'S*' : 'S', 'Solo (hide other layers)', () => {
            const cur = this.states.get(layer) ?? { ...DEFAULT_LAYER_STATE };
            this.states.set(layer, { ...cur, soloed: !cur.soloed });
            this.saveToStorage();
            this.render();
            this.onChange();
        });
        if (state.soloed) solo.style.color = '#ffcf66';
        row.appendChild(solo);

        const opacity = document.createElement('input');
        opacity.type = 'range';
        opacity.min = '0';
        opacity.max = '100';
        opacity.value = String(Math.round(state.opacity * 100));
        opacity.style.cssText = 'flex: 1; height: 10px;';
        opacity.title = 'Layer fill opacity';
        opacity.addEventListener('input', () => {
            const cur = this.states.get(layer) ?? { ...DEFAULT_LAYER_STATE };
            this.states.set(layer, { ...cur, opacity: parseInt(opacity.value, 10) / 100 });
            this.saveToStorage();
            this.onChange();
        });
        row.appendChild(opacity);

        return row;
    }

    private makeToggleBtn(text: string, title: string, onClick: () => void): HTMLElement {
        const btn = document.createElement('button');
        btn.textContent = text;
        btn.title = title;
        btn.style.cssText = 'background: rgba(40,40,40,0.8); border: 1px solid rgba(255,255,255,0.2); border-radius: 3px; color: #e0e0e0; padding: 2px 4px; cursor: pointer; font-size: 11px;';
        btn.addEventListener('click', (e) => { e.preventDefault(); onClick(); });
        return btn;
    }
}
