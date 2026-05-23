/**
 * E19.1 — global light default in localStorage. Reads + writes are
 * synchronous and tolerant of corrupt / missing storage (falls back to
 * `DEFAULT_LIGHT` in any error case). The result of `resolveLight()` is
 * what the renderer reads each frame: per-track override if set,
 * otherwise the global default.
 */
import { DEFAULT_LIGHT, LightVector } from './EditorState';

const KEY = 'swaytrace.light';

export function getGlobalLight(): LightVector {
    try {
        const raw = typeof localStorage !== 'undefined' && localStorage.getItem(KEY);
        if (!raw) return DEFAULT_LIGHT;
        const parsed = JSON.parse(raw);
        if (
            typeof parsed?.angle === 'number'
            && typeof parsed?.elevation === 'number'
            && Number.isFinite(parsed.angle)
            && Number.isFinite(parsed.elevation)
        ) {
            return clampLight(parsed);
        }
    } catch {
        // fall through to default
    }
    return DEFAULT_LIGHT;
}

export function setGlobalLight(light: LightVector): void {
    try {
        if (typeof localStorage !== 'undefined') {
            localStorage.setItem(KEY, JSON.stringify(clampLight(light)));
        }
    } catch {
        // localStorage unavailable (e.g. private mode) — silently ignore;
        // the value will fall back to DEFAULT_LIGHT on next read.
    }
}

export function resolveLight(trackLight: LightVector | undefined): LightVector {
    return trackLight ? clampLight(trackLight) : getGlobalLight();
}

function clampLight(l: LightVector): LightVector {
    return {
        angle: ((l.angle % 360) + 360) % 360,
        elevation: Math.max(0.1, Math.min(1, l.elevation)),
    };
}
