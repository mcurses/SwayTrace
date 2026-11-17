/**
 * Day cycle, sun position, atmosphere, and shadow strength — all the
 * time-of-day state that used to clutter Game. Extracted in E36.1.
 *
 * Two clocks:
 *  - Server-anchored: when `setWorldClock({worldStartEpochMs, cycleMs})`
 *    has been called, t derives from wall clock so every connected
 *    client sees the same sky and a reload restores the same time.
 *  - Local-advance: when no world clock is set (offline / pre-bootstrap),
 *    the sim ticks t forward at `dtMs / DAY_DURATION_MS` per step.
 *
 * The override (P099 `?time=HHMM`, editor slider, AgentFacade) pins t
 * to a fixed value; auto-cycle pauses while the override is set.
 *
 * Owner: Game holds one instance. `tick(stepMs)` runs in sim; `derive()`
 * runs per render frame and returns the (light, atmosphere, shadow)
 * triple to forward to WorldRenderer.
 */
import {
    advanceTime,
    atmosphereForTime,
    lightForTime,
    shadowStrengthForTime,
} from '../lighting/DayCycle';
import { resolveLight } from '../editor/lightStore';
import { Integrations } from '../editor/Integrations';

export interface DerivedLight {
    light: { angle: number; elevation: number };
    atmosphere: { r: number; g: number; b: number; a: number };
    shadowStrength: number;
}

export class DayCycleManager {
    private timeOfDay: number = 0.5;
    private timeOfDayOverride: number | null = null;
    private dayCycleEnabled: boolean = true;
    private currentLight: { angle: number; elevation: number } = { angle: 135, elevation: 0.6 };
    private currentAtmosphere: { r: number; g: number; b: number; a: number } = { r: 255, g: 255, b: 255, a: 0 };
    private currentShadowStrength: number = 1.0;
    /**
     * E29.5 — server-anchored world clock. When non-null, time-of-day
     * derives from wall clock so all connected clients see the same sky
     * and reloads restore the same time. Set once after the world-clock
     * fetch at bootstrap.
     */
    private worldClock: { worldStartEpochMs: number; cycleMs: number } | null = null;

    setWorldClock(wc: { worldStartEpochMs: number; cycleMs: number } | null): void {
        this.worldClock = wc;
        if (wc) this.timeOfDay = this.serverT();
    }

    /** Pin time-of-day to a fixed value; pass null to release. */
    setOverride(t: number | null): void {
        if (t === null) {
            this.timeOfDayOverride = null;
            return;
        }
        this.timeOfDayOverride = ((t % 1) + 1) % 1;
    }

    /** Active time-of-day — override if pinned, else cycle value. */
    getActive(): number {
        return this.timeOfDayOverride ?? this.timeOfDay;
    }

    isAuto(): boolean {
        return this.timeOfDayOverride === null;
    }

    /** Sim-step advance. No-op when pinned or when day cycle is disabled. */
    tick(stepMs: number): void {
        if (!this.dayCycleEnabled || this.timeOfDayOverride !== null) return;
        this.timeOfDay = this.worldClock
            ? this.serverT()
            : advanceTime(this.timeOfDay, stepMs);
    }

    /**
     * Recompute light + atmosphere + shadow strength from the current
     * active t. Caller passes through to WorldRenderer. Called once per
     * render frame.
     */
    derive(): DerivedLight {
        const activeT = this.timeOfDayOverride ?? this.timeOfDay;
        this.currentLight = lightForTime(activeT);
        this.currentAtmosphere = atmosphereForTime(activeT);
        this.currentShadowStrength = shadowStrengthForTime(activeT);
        return {
            light: this.currentLight,
            atmosphere: this.currentAtmosphere,
            shadowStrength: this.currentShadowStrength,
        };
    }

    /** E19.1 — per-track light override (falls back to global default). */
    loadLightForTrack(name: string): { angle: number; elevation: number } {
        const bundle = Integrations.isCustomTrack(name) ? Integrations.getPlayableTrackBundle(name) : undefined;
        return resolveLight(bundle?.light);
    }

    /**
     * Direct setter used after loadLightForTrack so the per-track
     * override takes effect immediately (before the next derive()).
     */
    setLight(light: { angle: number; elevation: number }): void {
        this.currentLight = light;
    }

    getCurrentLight(): { angle: number; elevation: number } {
        return this.currentLight;
    }

    getCurrentAtmosphere(): { r: number; g: number; b: number; a: number } {
        return this.currentAtmosphere;
    }

    getCurrentShadowStrength(): number {
        return this.currentShadowStrength;
    }

    private serverT(): number {
        const wc = this.worldClock;
        if (!wc) return this.timeOfDay;
        const elapsed = Date.now() - wc.worldStartEpochMs;
        return ((elapsed / wc.cycleMs) % 1 + 1) % 1;
    }
}
