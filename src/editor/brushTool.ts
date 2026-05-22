import { TrackDecoration } from './EditorState';

export interface BrushSettings {
    spacing: number;        // world units between stamps along the drag path
    scaleJitter: number;    // ±fraction (0 = no jitter, 0.2 = ±20%)
    rotationJitter: number; // ±radians
    aboveLayer: number;
    baseScale: number;
}

export interface StampPoint {
    x: number;
    y: number;
    scale: number;
    rotation: number;
}

/**
 * Given the polyline traced by the brush drag, return the stamp positions
 * + jittered scale/rotation per stamp. Pure — the caller (EditorManager)
 * wraps the result into `TrackDecoration` objects with sprite metadata.
 *
 * `rand01` lets tests inject deterministic randomness.
 */
export function computeBrushStamps(
    path: { x: number; y: number }[],
    settings: BrushSettings,
    rand01: () => number = Math.random,
): StampPoint[] {
    if (path.length === 0 || settings.spacing <= 0) return [];
    const stamps: StampPoint[] = [];
    let acc = 0;
    let nextAt = 0;
    // Always place one at the very start.
    stamps.push(jittered(path[0].x, path[0].y, settings, rand01));
    nextAt += settings.spacing;
    for (let i = 1; i < path.length; i++) {
        const dx = path[i].x - path[i - 1].x;
        const dy = path[i].y - path[i - 1].y;
        const segLen = Math.hypot(dx, dy);
        if (segLen === 0) continue;
        const ux = dx / segLen;
        const uy = dy / segLen;
        while (acc + segLen >= nextAt) {
            const t = nextAt - acc;
            const px = path[i - 1].x + ux * t;
            const py = path[i - 1].y + uy * t;
            stamps.push(jittered(px, py, settings, rand01));
            nextAt += settings.spacing;
        }
        acc += segLen;
    }
    return stamps;
}

function jittered(x: number, y: number, s: BrushSettings, rand01: () => number): StampPoint {
    const sj = (rand01() * 2 - 1) * s.scaleJitter;
    const rj = (rand01() * 2 - 1) * s.rotationJitter;
    return {
        x, y,
        scale: Math.max(0.1, s.baseScale * (1 + sj)),
        rotation: rj,
    };
}

export function stampsToDecorations(
    stamps: StampPoint[],
    sprite: string,
    aboveLayer: number,
): TrackDecoration[] {
    return stamps.map(s => ({
        id: 'brush_' + Math.random().toString(36).slice(2, 11),
        sprite,
        x: s.x,
        y: s.y,
        scale: s.scale,
        rotation: s.rotation,
        aboveLayer,
    }));
}
