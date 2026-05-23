/**
 * 10.2 — sidebar palette of available decoration sprites. Click a thumb
 * to "pick up" that sprite; the next click on the canvas in the Decor
 * tool stamps a TrackDecoration with the picked sprite.
 *
 * Sprite manifest is hardcoded for now (`SPRITE_MANIFEST` below) —
 * dynamic discovery via `require.context` is a follow-up. Keeping the
 * list tiny + explicit also makes it trivial to extend with metadata
 * (default scale per sprite, etc.) later.
 */

export interface SpriteEntry {
    src: string;
    label: string;
    defaultScale: number;
}

export const SPRITE_MANIFEST: SpriteEntry[] = [
    { src: 'assets/decor/palm.svg', label: 'Palm', defaultScale: 1.0 },
    { src: 'assets/decor/parallax/chasm.svg', label: 'Chasm', defaultScale: 1.0 },
];

export class SpritePalette {
    private container: HTMLElement;
    private picked: SpriteEntry | null = null;
    private onPick: (entry: SpriteEntry | null) => void;

    constructor(parent: HTMLElement, onPick: (entry: SpriteEntry | null) => void) {
        this.onPick = onPick;
        this.container = document.createElement('div');
        this.container.className = 'editor-sprite-palette';
        // E14 UX — dock to BOTTOM-RIGHT. Top-left is the toolbar, top-right
        // is the LayerPanel; the sprite picker is decor-tool-only and best
        // sits out of the way until the user clicks Decor (D). Scrolls
        // internally for tall sprite manifests.
        this.container.style.cssText = [
            'position: fixed', 'bottom: 10px', 'right: 10px',
            'width: 96px', 'max-height: 55vh', 'overflow-y: auto',
            'padding: 6px',
            'background: rgba(20,20,20,0.92)',
            'border: 1px solid rgba(255,255,255,0.15)',
            'border-radius: 6px', 'color: #e0e0e0',
            'font-family: monospace', 'font-size: 10px',
            'z-index: 999', 'display: flex', 'flex-direction: column', 'gap: 4px',
        ].join(';');
        parent.appendChild(this.container);
        this.render();
    }

    setVisibility(visible: boolean): void {
        this.container.style.display = visible ? 'flex' : 'none';
    }

    getPicked(): SpriteEntry | null {
        return this.picked;
    }

    destroy(): void {
        this.container.remove();
    }

    private render(): void {
        this.container.innerHTML = '';
        const header = document.createElement('div');
        header.textContent = 'Sprites';
        header.style.cssText = 'font-weight: bold; color: #ffcf66; margin-bottom: 2px;';
        this.container.appendChild(header);
        for (const entry of SPRITE_MANIFEST) {
            this.container.appendChild(this.renderThumb(entry));
        }
    }

    private renderThumb(entry: SpriteEntry): HTMLElement {
        const btn = document.createElement('button');
        btn.title = `${entry.label} — click to pick (then click on canvas in Decor tool)`;
        const isPicked = this.picked?.src === entry.src;
        btn.style.cssText = [
            'display: flex', 'flex-direction: column', 'align-items: center',
            'background: rgba(40,40,40,0.8)',
            `border: ${isPicked ? '2px solid #3478f6' : '1px solid rgba(255,255,255,0.2)'}`,
            'border-radius: 3px', 'color: #e0e0e0',
            'padding: 4px', 'cursor: pointer',
        ].join(';');
        const img = document.createElement('img');
        img.src = entry.src;
        img.style.cssText = 'width: 48px; height: 48px; object-fit: contain;';
        img.alt = entry.label;
        btn.appendChild(img);
        const label = document.createElement('span');
        label.textContent = entry.label;
        label.style.cssText = 'font-size: 9px; margin-top: 2px;';
        btn.appendChild(label);
        btn.addEventListener('click', (e) => {
            e.preventDefault();
            this.picked = isPicked ? null : entry;
            this.onPick(this.picked);
            this.render();
        });
        return btn;
    }
}
