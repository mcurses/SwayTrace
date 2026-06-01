/**
 * E21 — runtime day-cycle debug widget. Mounted onto document.body when
 * `?debug=1` is in the URL (or `window.__SWAYTRACE_DEBUG__ === true`).
 *
 * Lives in play mode (where you can actually see the sky change). Polls
 * Game.getActiveTimeOfDay() via rAF and pushes Game.setTimeOfDayOverride
 * on slider drag. "Resume auto" releases the override.
 *
 * Plain DOM — avoids spinning up another React root + MantineProvider
 * just for one slider. Styled to match the in-game HUD aesthetic.
 */

interface ShadowStatRow {
    L: number;
    skipped: boolean;
    hasStaticCaster: boolean;
    hasDynamicCaster: boolean;
    added: boolean;
    alpha: number;
}

interface DayCycleHooks {
    getTimeOfDay: () => { t: number; auto: boolean };
    setTimeOfDay: (t: number | null) => void;
    // Optional live-light readouts for diagnosing shadow bugs.
    getLightReadout?: () => { angle: number; elevation: number; shadowStrength: number };
    // P024 — per-layer shadow state (last rendered frame).
    getShadowStats?: () => readonly ShadowStatRow[];
    // P085 — force a fresh lighting bake. Returns the bake ms, or -1 if
    // the bake was skipped (no lamps / WebGL2 unavailable).
    rebakeLighting?: () => number;
}

const RESOLUTION = 1000; // slider integer range; t = value / RESOLUTION

export class DayCycleHUD {
    private container: HTMLDivElement;
    private slider: HTMLInputElement;
    private clockLabel: HTMLSpanElement;
    private statusLabel: HTMLSpanElement;
    private resumeBtn: HTMLButtonElement;
    private readoutLabel: HTMLSpanElement | null = null;
    private shadowLabel: HTMLPreElement | null = null;
    private rafHandle: number | null = null;
    private destroyed = false;

    constructor(private hooks: DayCycleHooks) {
        this.container = document.createElement('div');
        this.container.id = 'daycycle-hud';
        // E32.6 — position-fixed offsets removed. The HUD now lives
        // inside the play-mode BR PanelSlot (host div with id
        // `debug-hud-host`); the slot owns positioning + stacking
        // with the player controls row above it. If the slot host
        // isn't mounted yet (debug=1 flag toggled before AppUI
        // hydrates), we fall back to document.body so the HUD still
        // appears — just unanchored.
        Object.assign(this.container.style, {
            padding: '8px 10px',
            background: 'rgba(20, 20, 24, 0.78)',
            border: '1px solid rgba(255, 255, 255, 0.12)',
            borderRadius: '6px',
            color: '#ddd',
            font: '11px / 1.2 monospace',
            minWidth: '220px',
            backdropFilter: 'blur(4px)',
        });

        // Header line: title + clock
        const header = document.createElement('div');
        Object.assign(header.style, {
            display: 'flex',
            justifyContent: 'space-between',
            marginBottom: '4px',
        });
        const title = document.createElement('span');
        title.textContent = 'Day cycle';
        title.style.color = '#ffd43b';
        title.style.fontWeight = '600';
        this.clockLabel = document.createElement('span');
        this.clockLabel.textContent = '--:--';
        this.clockLabel.style.fontVariantNumeric = 'tabular-nums';
        header.appendChild(title);
        header.appendChild(this.clockLabel);
        this.container.appendChild(header);

        // Slider
        this.slider = document.createElement('input');
        this.slider.type = 'range';
        this.slider.min = '0';
        this.slider.max = String(RESOLUTION);
        this.slider.step = '1';
        this.slider.value = '500';
        this.slider.style.width = '100%';
        this.slider.style.margin = '4px 0';
        this.slider.addEventListener('input', () => {
            // Slider drag → pin time-of-day (releases on Resume).
            const t = parseInt(this.slider.value, 10) / RESOLUTION;
            this.hooks.setTimeOfDay(t);
        });
        this.container.appendChild(this.slider);

        // Footer line: status + resume button
        const footer = document.createElement('div');
        Object.assign(footer.style, {
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            marginTop: '2px',
        });
        this.statusLabel = document.createElement('span');
        this.statusLabel.textContent = 'auto (2-min day)';
        this.statusLabel.style.color = '#888';
        this.resumeBtn = document.createElement('button');
        this.resumeBtn.textContent = 'Resume auto';
        Object.assign(this.resumeBtn.style, {
            background: 'transparent',
            border: '1px solid rgba(255, 255, 255, 0.25)',
            color: '#ddd',
            padding: '2px 6px',
            font: '10px monospace',
            cursor: 'pointer',
            borderRadius: '3px',
        });
        this.resumeBtn.addEventListener('click', () => {
            this.hooks.setTimeOfDay(null);
        });
        footer.appendChild(this.statusLabel);
        footer.appendChild(this.resumeBtn);
        this.container.appendChild(footer);

        // P085 — Rebake Lighting button. Hot-reloads the per-layer light
        // bake without leaving the game; useful after tweaking
        // streetLamps constants or moving the camera into a fresh
        // visible area whose bake needs refreshing.
        if (this.hooks.rebakeLighting) {
            const rebakeRow = document.createElement('div');
            Object.assign(rebakeRow.style, {
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                marginTop: '4px',
            });
            const rebakeLabel = document.createElement('span');
            rebakeLabel.textContent = 'Lighting';
            rebakeLabel.style.color = '#888';
            const rebakeBtn = document.createElement('button');
            rebakeBtn.textContent = 'Rebake';
            Object.assign(rebakeBtn.style, {
                background: 'transparent',
                border: '1px solid rgba(255, 255, 255, 0.25)',
                color: '#ddd',
                padding: '2px 6px',
                font: '10px monospace',
                cursor: 'pointer',
                borderRadius: '3px',
            });
            rebakeBtn.addEventListener('click', () => {
                const ms = this.hooks.rebakeLighting!();
                rebakeLabel.textContent = ms >= 0
                    ? `baked ${Math.round(ms)}ms`
                    : 'no lamps';
                rebakeLabel.style.color = ms >= 0 ? '#a3e635' : '#888';
                window.setTimeout(() => {
                    rebakeLabel.textContent = 'Lighting';
                    rebakeLabel.style.color = '#888';
                }, 2000);
            });
            rebakeRow.appendChild(rebakeLabel);
            rebakeRow.appendChild(rebakeBtn);
            this.container.appendChild(rebakeRow);
        }

        // Optional readout: live light angle / elevation / shadow strength.
        // Useful for diagnosing shadow-visibility bugs without DevTools.
        if (this.hooks.getLightReadout) {
            this.readoutLabel = document.createElement('span');
            Object.assign(this.readoutLabel.style, {
                display: 'block',
                marginTop: '4px',
                color: '#bbb',
                fontVariantNumeric: 'tabular-nums',
            });
            this.container.appendChild(this.readoutLabel);
        }

        // P024 — per-layer shadow state. One row per receiver layer:
        // L=N skip|S|D|A α=0.NN — quickly tells you whether a layer
        // early-exited, has casters, painted geometry, and at what alpha.
        if (this.hooks.getShadowStats) {
            this.shadowLabel = document.createElement('pre');
            Object.assign(this.shadowLabel.style, {
                margin: '4px 0 0 0',
                color: '#bbb',
                font: '10px / 1.25 monospace',
                whiteSpace: 'pre',
                fontVariantNumeric: 'tabular-nums',
            });
            this.container.appendChild(this.shadowLabel);
        }

        const host = document.getElementById('debug-hud-host') ?? document.body;
        host.appendChild(this.container);
        this.tick();
    }

    private tick = (): void => {
        if (this.destroyed) return;
        const { t, auto } = this.hooks.getTimeOfDay();
        const value = Math.round(t * RESOLUTION);
        // Don't fight a user drag — only update slider value when auto.
        if (auto && document.activeElement !== this.slider) {
            this.slider.value = String(value);
        }
        // Always update the clock + status (cheap text writes).
        const totalMin = Math.round(t * 1440);
        const h = Math.floor(totalMin / 60) % 24;
        const m = totalMin % 60;
        this.clockLabel.textContent =
            `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}`;
        if (auto) {
            this.statusLabel.textContent = 'auto (2-min day)';
            this.statusLabel.style.color = '#888';
            this.resumeBtn.disabled = true;
            this.resumeBtn.style.opacity = '0.4';
            this.resumeBtn.style.cursor = 'default';
        } else {
            this.statusLabel.textContent = 'paused — slider';
            this.statusLabel.style.color = '#ffa94d';
            this.resumeBtn.disabled = false;
            this.resumeBtn.style.opacity = '1';
            this.resumeBtn.style.cursor = 'pointer';
        }
        if (this.readoutLabel && this.hooks.getLightReadout) {
            const r = this.hooks.getLightReadout();
            this.readoutLabel.textContent =
                `angle ${r.angle.toFixed(0)}°  elev ${r.elevation.toFixed(2)}  shadow ${r.shadowStrength.toFixed(2)}`;
        }
        if (this.shadowLabel && this.hooks.getShadowStats) {
            const stats = this.hooks.getShadowStats();
            if (stats.length === 0) {
                this.shadowLabel.textContent = 'shadows: (no compositeTrack yet)';
            } else {
                const rows = stats.map(s => {
                    const flag = s.skipped ? 'SKIP'
                        : s.added ? 'PAINT'
                        : 'empty';
                    const sc = s.hasStaticCaster ? 'S' : '·';
                    const dc = s.hasDynamicCaster ? 'D' : '·';
                    return `L${s.L.toString().padStart(2)}  ${flag.padEnd(5)} ${sc}${dc}  α=${s.alpha.toFixed(2)}`;
                });
                this.shadowLabel.textContent = 'shadows:\n' + rows.join('\n');
            }
        }
        this.rafHandle = requestAnimationFrame(this.tick);
    };

    destroy(): void {
        this.destroyed = true;
        if (this.rafHandle !== null) cancelAnimationFrame(this.rafHandle);
        this.container.remove();
    }
}

/**
 * Mount the day-cycle HUD if the debug flag is set. Idempotent — calling
 * twice returns the existing instance.
 */
let mounted: DayCycleHUD | null = null;
export function mountDayCycleHUDIfDebug(hooks: DayCycleHooks): DayCycleHUD | null {
    if (mounted) return mounted;
    try {
        const params = new URLSearchParams(window.location.search);
        const enabled = params.get('debug') === '1'
            || (window as unknown as { __SWAYTRACE_DEBUG__?: boolean }).__SWAYTRACE_DEBUG__ === true;
        if (!enabled) return null;
    } catch {
        return null;
    }
    mounted = new DayCycleHUD(hooks);
    return mounted;
}
