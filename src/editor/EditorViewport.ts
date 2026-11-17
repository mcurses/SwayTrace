import WheelGestures from 'wheel-gestures';
import { Dimensions } from '../utils/Utils';
import { EDITOR_GRID_SIZE } from '../config/Scale';

export interface ViewTransform {
    x: number;
    y: number;
    scale: number;
}

export class EditorViewport {
    private canvas: HTMLCanvasElement;
    private transform: ViewTransform = { x: 0, y: 0, scale: 1 };
    private wheelGestures: any;
    private momentum = { vx: 0, vy: 0 };
    private lastFrameTime = 0;
    private animationId?: number;
    private readonly MOMENTUM_DECAY = 0.95;
    private readonly MOMENTUM_THRESHOLD = 0.1;
    private isDragging = false;
    private lastMousePos = { x: 0, y: 0 };

    public static readonly MIN_SCALE = 0.05;
    public static readonly MAX_SCALE = 4.0;

    constructor(canvas: HTMLCanvasElement) {
        this.canvas = canvas;
        this.setupWheelGestures();
        this.setupMouseEvents();
        this.startMomentumLoop();
    }

    private setupWheelGestures(): void {
        // Use wheel-gestures for trackpad support
        try {
            this.wheelGestures = WheelGestures();
            this.wheelGestures.on(this.canvas);

            this.canvas.addEventListener('wheel', (event: WheelEvent) => this.handleWheel(event));
        } catch (error) {
            console.warn('WheelGestures not available, falling back to basic wheel events');
            this.setupFallbackWheel();
        }
    }

    private setupFallbackWheel(): void {
        this.canvas.addEventListener('wheel', (e) => this.handleWheel(e));
    }

    private handleWheel(event: WheelEvent): void {
        event.preventDefault();
        const rect = this.canvas.getBoundingClientRect();
        const cursorX = event.clientX - rect.left;
        const cursorY = event.clientY - rect.top;
        // Browser convention: pinch on macOS trackpads fires wheel with ctrlKey.
        // Mouse wheels (deltaMode === 1, deltaY integer step) also zoom by
        // default. Plain two-finger trackpad scroll keeps the existing pan.
        const isPinch = event.ctrlKey;
        const isMouseWheel = event.deltaMode === 1 && Math.abs(event.deltaX) < 0.001;
        if (isPinch || isMouseWheel) {
            // Negative deltaY → wheel up → zoom in.
            const factor = Math.exp(-event.deltaY * (isPinch ? 0.01 : 0.1));
            this.zoomBy(factor, cursorX, cursorY);
            return;
        }
        // Two-finger pan.
        if (event.deltaX || event.deltaY) {
            this.transform.x -= event.deltaX;
            this.transform.y -= event.deltaY;
            this.momentum.vx = -event.deltaX * 0.1;
            this.momentum.vy = -event.deltaY * 0.1;
        }
    }

    /**
     * Scale by `factor` around the screen-space pivot (cursor position).
     * The world point under the pivot stays fixed after zoom.
     */
    public zoomBy(factor: number, pivotScreenX: number, pivotScreenY: number): void {
        const oldScale = this.transform.scale;
        const newScale = Math.max(EditorViewport.MIN_SCALE, Math.min(EditorViewport.MAX_SCALE, oldScale * factor));
        if (newScale === oldScale) return;
        // World point under pivot before:  (pivot - transform) / oldScale
        // After zoom we want the same world point to map back to pivot:
        //   pivot = world * newScale + newTransform  →  newTransform = pivot - world * newScale
        const worldX = (pivotScreenX - this.transform.x) / oldScale;
        const worldY = (pivotScreenY - this.transform.y) / oldScale;
        this.transform.scale = newScale;
        this.transform.x = pivotScreenX - worldX * newScale;
        this.transform.y = pivotScreenY - worldY * newScale;
    }

    /** Reset scale to 1 and center the supplied world rect in the canvas. */
    public reset(mapSize: { width: number; height?: number }): void {
        const w = mapSize.width;
        const h = mapSize.height ?? mapSize.width;
        this.transform.scale = 1;
        this.transform.x = this.canvas.width / 2 - w / 2;
        this.transform.y = this.canvas.height / 2 - h / 2;
        this.momentum.vx = 0;
        this.momentum.vy = 0;
    }

    private setupMouseEvents(): void {
        this.canvas.addEventListener('mousedown', (e) => {
            if (e.button === 1 || (e.button === 0 && e.metaKey)) { // Middle mouse or Cmd+click
                this.isDragging = true;
                this.lastMousePos = { x: e.clientX, y: e.clientY };
                e.preventDefault();
            }
        });

        this.canvas.addEventListener('mousemove', (e) => {
            if (this.isDragging) {
                const deltaX = e.clientX - this.lastMousePos.x;
                const deltaY = e.clientY - this.lastMousePos.y;
                
                this.transform.x += deltaX;
                this.transform.y += deltaY;
                
                this.momentum.vx = deltaX * 0.1;
                this.momentum.vy = deltaY * 0.1;
                
                this.lastMousePos = { x: e.clientX, y: e.clientY };
                e.preventDefault();
            }
        });

        this.canvas.addEventListener('mouseup', (e) => {
            if (e.button === 1 || e.button === 0) {
                this.isDragging = false;
            }
        });

        this.canvas.addEventListener('mouseleave', () => {
            this.isDragging = false;
        });
    }

    private startMomentumLoop(): void {
        const loop = (time: number) => {
            if (this.lastFrameTime > 0) {
                const dt = Math.min(time - this.lastFrameTime, 16.67); // Cap at 60fps
                this.updateMomentum(dt);
            }
            this.lastFrameTime = time;
            this.animationId = requestAnimationFrame(loop);
        };
        this.animationId = requestAnimationFrame(loop);
    }

    private updateMomentum(dt: number): void {
        const speed = Math.sqrt(this.momentum.vx * this.momentum.vx + this.momentum.vy * this.momentum.vy);
        
        if (speed > this.MOMENTUM_THRESHOLD) {
            this.transform.x += this.momentum.vx;
            this.transform.y += this.momentum.vy;
            
            this.momentum.vx *= this.MOMENTUM_DECAY;
            this.momentum.vy *= this.MOMENTUM_DECAY;
        } else {
            this.momentum.vx = 0;
            this.momentum.vy = 0;
        }
    }

    public getTransform(): ViewTransform {
        return { ...this.transform };
    }

    public setTransform(transform: Partial<ViewTransform>): void {
        Object.assign(this.transform, transform);
    }

    public worldToScreen(worldX: number, worldY: number): { x: number; y: number } {
        return {
            x: (worldX * this.transform.scale) + this.transform.x,
            y: (worldY * this.transform.scale) + this.transform.y
        };
    }

    public screenToWorld(screenX: number, screenY: number): { x: number; y: number } {
        return {
            x: (screenX - this.transform.x) / this.transform.scale,
            y: (screenY - this.transform.y) / this.transform.scale
        };
    }

    public applyTransform(ctx: CanvasRenderingContext2D): void {
        ctx.setTransform(
            this.transform.scale, 0, 0, this.transform.scale,
            this.transform.x, this.transform.y
        );
    }

    public resetTransform(ctx: CanvasRenderingContext2D): void {
        ctx.setTransform(1, 0, 0, 1, 0, 0);
    }

    /**
     * Fit `bounds` into the canvas. `insets` (S63.10) is the screen space the
     * editor's panels cover on each side; the bounds are fitted into what is
     * left. When the panels would leave too little room (a small screen), the
     * whole canvas is used instead.
     */
    public fitToView(
        bounds: { minX: number; minY: number; maxX: number; maxY: number },
        padding: number = 50,
        insets: { top: number; right: number; bottom: number; left: number } = { top: 0, right: 0, bottom: 0, left: 0 },
    ): void {
        const boundsWidth = bounds.maxX - bounds.minX;
        const boundsHeight = bounds.maxY - bounds.minY;

        if (boundsWidth === 0 || boundsHeight === 0) return;

        let area = {
            left: insets.left,
            top: insets.top,
            width: this.canvas.width - insets.left - insets.right,
            height: this.canvas.height - insets.top - insets.bottom,
        };
        if (area.width < EditorViewport.MIN_FIT_AREA || area.height < EditorViewport.MIN_FIT_AREA) {
            area = { left: 0, top: 0, width: this.canvas.width, height: this.canvas.height };
        }

        const scaleX = (area.width - padding * 2) / boundsWidth;
        const scaleY = (area.height - padding * 2) / boundsHeight;
        const scale = Math.min(scaleX, scaleY, 2); // Cap max zoom

        const centerX = (bounds.minX + bounds.maxX) / 2;
        const centerY = (bounds.minY + bounds.maxY) / 2;

        this.transform.scale = scale;
        this.transform.x = area.left + area.width / 2 - centerX * scale;
        this.transform.y = area.top + area.height / 2 - centerY * scale;
    }

    /** Smallest free width/height (px) the panels may leave before a fit ignores them. */
    public static readonly MIN_FIT_AREA = 240;

    public destroy(): void {
        if (this.animationId) {
            cancelAnimationFrame(this.animationId);
        }
        if (this.wheelGestures && typeof this.wheelGestures.destroy === 'function') {
            this.wheelGestures.destroy();
        }
    }
}
