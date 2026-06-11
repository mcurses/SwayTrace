/**
 * S43.1 — walk every known canvas owner in the runtime and produce the
 * entry list for `summarizeCanvasMemory`. Debug-only code: reaches
 * into private fields via bracket access (same convention as
 * AgentFacade) and is defensive about everything being nullable —
 * a missing owner is reported as absent, never thrown on.
 *
 * Categories:
 *   main          — the on-screen game canvas
 *   layerSurface  — per-road-layer track canvases (TrackLifecycle)
 *   trackRef      — the legacy full-map reference canvas
 *   trails        — TiledCanvas tile grids (allocated bytes; capacity
 *                   reported separately in `trails` detail)
 *   lighting      — baked lighting canvases + ramp lit canvas
 *   minimap       — the offscreen minimap canvas
 *   scratch       — shadow / lamp-shadow per-frame scratch canvases
 *   glPass        — RampTrailGL / ramp-light GL canvases
 */

import { CanvasMemEntry, CanvasMemReport, summarizeCanvasMemory } from './canvasMemory';
import type TiledCanvas from '../utils/TiledCanvas';

export interface TrailLayerDetail {
    layer: number;
    allocatedTiles: number;
    capacityTiles: number;
    bytes: number;
}

export interface CanvasMemoryDump extends CanvasMemReport {
    trails: TrailLayerDetail[];
}

function pushCanvas(entries: CanvasMemEntry[], category: string, c: unknown): void {
    const canvas = c as { width?: number; height?: number } | null | undefined;
    if (!canvas || typeof canvas.width !== 'number' || typeof canvas.height !== 'number') return;
    entries.push({ category, width: canvas.width, height: canvas.height });
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function collectCanvasMemory(game: any): CanvasMemoryDump {
    const entries: CanvasMemEntry[] = [];
    const trails: TrailLayerDetail[] = [];

    pushCanvas(entries, 'main', game?.canvas);
    pushCanvas(entries, 'trackRef', game?.trackCanvas);
    pushCanvas(entries, 'minimap', game?.miniMapCanvas);

    // S43.3 — layer surfaces are { canvas, originX, originY } now.
    const layerCanvases: Map<number, { canvas: HTMLCanvasElement }> | null = game?.trackLayerCanvases ?? null;
    if (layerCanvases) {
        for (const s of layerCanvases.values()) pushCanvas(entries, 'layerSurface', s?.canvas);
    }

    const trailsByLayer: Map<number, TiledCanvas> | null = game?.trailsByLayer ?? null;
    if (trailsByLayer) {
        for (const [layer, tc] of trailsByLayer.entries()) {
            if (typeof tc?.getMemoryInfo !== 'function') continue;
            const info = tc.getMemoryInfo();
            trails.push({ layer, ...info });
            entries.push({ category: 'trails', width: 0, height: 0, bytes: info.bytes });
        }
    }

    const track = game?.track;
    if (track) {
        const roadLayers: number[] = track.getRoadLayers?.() ?? [];
        for (const L of roadLayers) {
            pushCanvas(entries, 'lighting', track.getLightingCanvas?.(L));
        }
        pushCanvas(entries, 'lighting', track?.lighting?.rampLitCanvas);
    }

    const wr = game?.worldRenderer;
    if (wr) {
        pushCanvas(entries, 'scratch', wr.shadowCanvas);
        pushCanvas(entries, 'scratch', wr.lampShadowScratch);
        pushCanvas(entries, 'glPass', wr.rampTrailGL?.canvas);
        pushCanvas(entries, 'glPass', wr.rampLightGL?.canvas);
    }

    return { ...summarizeCanvasMemory(entries), trails };
}
