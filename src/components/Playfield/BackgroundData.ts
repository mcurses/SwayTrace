import Vector from "../../utils/Vector";
import {ParallaxLayer} from "./Background";
import {generateStarfield} from "../../runtime/proceduralStarfield";

// P122 — only PNG-backed presets stay in this map. The starField preset
// is now generated procedurally (P123) so its tiles don't ship as PNGs.
export const BACKGROUND_IMAGE_SOURCES: Record<string, string> = {
    jungle_top: "assets/jungle_top_a.png",
    jungle_mid: "assets/jungle_med.png",
    jungle_bottom: "assets/jungle_bottom2.png",
};

// P122/P123 — which BACKGROUND_IMAGE_SOURCES keys each PNG-backed preset
// uses. starField has no entry: its canvases are generated, not loaded.
const PRESET_KEYS: Record<string, string[]> = {
    jungle: ['jungle_top', 'jungle_mid', 'jungle_bottom'],
};

// P123 — fixed tile sizes for the procedural starfield. Match the
// originals so scale tuning in starField() doesn't shift visually.
const STARFIELD_TILE_SIZE = 1024;

class BackgroundData {
    // dict with image names as keys and HTMLImageElements as values.
    // Lazily populated on first request per key.
    private images: { [key: string]: HTMLImageElement } = {};

    // P123 — procedural starfield canvases. Generated once on first
    // request and reused across track loads.
    private starfieldCanvases: { rich?: HTMLCanvasElement; lo?: HTMLCanvasElement } = {};

    constructor() {
        // P122/P123 — no eager preload. Procedural layers are built on
        // demand; PNG-backed layers are loaded on demand from getLayers().
    }

    private ensure(key: string): HTMLImageElement {
        let img = this.images[key];
        if (!img) {
            const src = BACKGROUND_IMAGE_SOURCES[key];
            if (!src) throw new Error(`Unknown background image key: ${key}`);
            img = new Image();
            img.src = src;
            this.images[key] = img;
        }
        return img;
    }

    private waitFor(keys: string[]): Promise<unknown> {
        return Promise.all(keys.map(k => {
            const img = this.ensure(k);
            if (img.complete && img.naturalWidth > 0) return Promise.resolve();
            return new Promise<void>(resolve => {
                img.onload = () => resolve();
                img.onerror = () => resolve(); // don't block on missing assets
            });
        }));
    }

    private ensureStarfield(): { rich: HTMLCanvasElement; lo: HTMLCanvasElement } {
        if (!this.starfieldCanvases.rich) {
            this.starfieldCanvases.rich = generateStarfield({
                size: STARFIELD_TILE_SIZE,
                density: 1.0,
                seed: 1337,
                includeGalaxies: true,
            });
        }
        if (!this.starfieldCanvases.lo) {
            // P124 — keep in sync with `proc:starfield-lo` default in
            // WorldRenderer.generateProceduralBgSprite.
            this.starfieldCanvases.lo = generateStarfield({
                size: STARFIELD_TILE_SIZE,
                density: 0.18,
                seed: 4242,
                includeGalaxies: false,
            });
        }
        return { rich: this.starfieldCanvases.rich, lo: this.starfieldCanvases.lo };
    }

    getLayers(name: string): Promise<ParallaxLayer[]> {
        if (name === 'starField') {
            return Promise.resolve(this.starField());
        }
        const keys = PRESET_KEYS[name];
        if (!keys) {
            return Promise.reject(new Error(`Background not found: ${name}`));
        }
        return this.waitFor(keys).then(() => {
            switch (name) {
                case 'jungle': return this.jungle();
                default: throw new Error(`Background not found: ${name}`);
            }
        });
    }

    private starField = (): ParallaxLayer[] => {
        const { rich, lo } = this.ensureStarfield();
        return [
            {
                img: lo,
                z: .95,
                offset: new Vector(0, 0),
                cropSize: {width: STARFIELD_TILE_SIZE, height: STARFIELD_TILE_SIZE},
                size: {width: STARFIELD_TILE_SIZE, height: STARFIELD_TILE_SIZE},
                scale: 1.9,
            },
            {
                img: lo,
                z: .987,
                offset: new Vector(0, 0),
                cropSize: {width: STARFIELD_TILE_SIZE, height: STARFIELD_TILE_SIZE},
                size: {width: STARFIELD_TILE_SIZE, height: STARFIELD_TILE_SIZE},
                scale: 1.5,
            },
            {
                img: rich,
                z: .998,
                offset: new Vector(0, 0),
                cropSize: {width: STARFIELD_TILE_SIZE, height: STARFIELD_TILE_SIZE},
                size: {width: STARFIELD_TILE_SIZE, height: STARFIELD_TILE_SIZE},
                scale: 3.0,
            },
        ];
    };

    private jungle = (): ParallaxLayer[] => [
        {
            img: this.images.jungle_bottom,
            z: .95,
            offset: new Vector(0, 0),
            cropSize: {width: 1024, height: 1024},
            size: {width: 1024, height: 1024}, // kept for backward compatibility
            scale: 1,
        },
        {
            img: this.images.jungle_mid,
            z: .867,
            offset: new Vector(0, 0),
            cropSize: {width: 1024, height: 1024},
            size: {width: 1024, height: 1024}, // kept for backward compatibility
            scale: 1.1,
        },
        {
            img: this.images.jungle_top,
            z: .785,
            offset: new Vector(0, 0),
            cropSize: {width: 1024, height: 1024},
            size: {width: 1024, height: 1024}, // kept for backward compatibility
            scale: 1.2,
        },
    ]
}

export default BackgroundData;
