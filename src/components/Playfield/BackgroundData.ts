import Vector from "../../utils/Vector";
import {ParallaxLayer} from "./Background";

export const BACKGROUND_IMAGE_SOURCES: Record<string, string> = {
    parallaxLayer1: "assets/starfield-tile.png",
    parallaxLayer2: "assets/starfield-tile-loDens.png",
    parallaxLayer3: "assets/starfield-tile-loDens.png",
    jungle_top: "assets/jungle_top_a.png",
    jungle_mid: "assets/jungle_med.png",
    jungle_bottom: "assets/jungle_bottom2.png",
};

// P122 — which BACKGROUND_IMAGE_SOURCES keys each preset actually uses.
// Used to fetch ONLY the relevant tiles at boot (or rather, at the
// first track-load that asks for this preset) instead of preloading all
// 5 PNGs every page. Pre-fix the constructor eagerly fetched ~9.7 MB
// of background tiles for every client even if they only played
// starField (saving ~7.6 MB) or jungle (saving ~1.8 MB).
const PRESET_KEYS: Record<string, string[]> = {
    starField: ['parallaxLayer1', 'parallaxLayer2', 'parallaxLayer3'],
    jungle: ['jungle_top', 'jungle_mid', 'jungle_bottom'],
};

class BackgroundData {
    // dict with image names as keys and HTMLImageElements as values.
    // Lazily populated on first request per key.
    private images: { [key: string]: HTMLImageElement } = {};

    constructor() {
        // P122 — no eager preload. Each preset's images are loaded on
        // demand from getLayers() so unused presets stay off-network.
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

    getLayers(name: string): Promise<ParallaxLayer[]> {
        const keys = PRESET_KEYS[name];
        if (!keys) {
            return Promise.reject(new Error(`Background not found: ${name}`));
        }
        return this.waitFor(keys).then(() => {
            switch (name) {
                case 'starField': return this.starField();
                case 'jungle': return this.jungle();
                default: throw new Error(`Background not found: ${name}`);
            }
        });
    }

    private starField = (): ParallaxLayer[] => [
        {
            img: this.images.parallaxLayer3,
            z: .95,
            offset: new Vector(0, 0),
            cropSize: {width: 1024, height: 1024},
            size: {width: 1024, height: 1024}, // kept for backward compatibility
            scale: 1.9,
        },
        {
            img: this.images.parallaxLayer2,
            z: .987,
            offset: new Vector(0, 0),
            cropSize: {width: 1024, height: 1024},
            size: {width: 1024, height: 1024}, // kept for backward compatibility
            scale: 1.5,
        },
        {
            img: this.images.parallaxLayer1,
            z: .998,
            offset: new Vector(0, 0),
            cropSize: {width: 1024, height: 1024},
            size: {width: 1024, height: 1024}, // kept for backward compatibility
            scale: 3.0,
        },
    ]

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
