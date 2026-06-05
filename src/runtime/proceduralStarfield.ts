// P123 — procedural starfield generator.
//
// Replaces `assets/starfield-tile.png` (1.2 MB) and
// `assets/starfield-tile-loDens.png` (650 KB) with a pure procedural
// pass over an offscreen <canvas>. Two variants matching the originals:
// - hi-density: ~1100 stars/256² + 4 background galaxies + dust
// - lo-density: ~720 stars/256² (density=0.65), no galaxies
//
// Visual feel tuned against the references via
// `scripts/p123-iterate.mjs` — see /tmp/p123-starfield/out/ for the
// side-by-side comparison sheets that drove the parameter choices.
//
// P125 — added `resolveStarfieldOptions` + `safeGenerateStarfield` so
// the rich+lo callers in WorldRenderer and BackgroundData share one
// mobile-safe defaults table and one try/catch wrapper. iPhone Safari
// OOMs the 1024² + galaxies render under tight memory; this resolves
// to a 512² + no-galaxies tile on `isLowPerfMobile()`. Failures fall
// back to a tiny black tile so a generation crash never blanks the
// whole page.

export interface StarfieldOptions {
    size: number;             // square tile edge in pixels
    density?: number;         // 1.0 → hi-density; 0.65 → lo-density
    seed?: number;            // deterministic across reloads
    includeGalaxies?: boolean; // hi-density layer only
    bgRGB?: [number, number, number];
}

export type StarfieldVariant = 'rich' | 'lo';

export function generateStarfield(opts: StarfieldOptions): HTMLCanvasElement {
    const {
        size,
        density = 1.0,
        seed = 1,
        includeGalaxies = false,
        bgRGB = [0, 0, 0],
    } = opts;

    // Mulberry32 — small deterministic PRNG, no Math.random.
    let s = (seed >>> 0) || 1;
    const rand = (): number => {
        s = (s + 0x6D2B79F5) >>> 0;
        let t = s;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return (((t ^ (t >>> 14)) >>> 0) / 4294967296);
    };
    const randRange = (a: number, b: number): number => a + (b - a) * rand();

    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = `rgb(${bgRGB[0]},${bgRGB[1]},${bgRGB[2]})`;
    ctx.fillRect(0, 0, size, size);

    if (includeGalaxies) {
        drawGalaxies(ctx, size, rand, randRange);
    }

    drawStars(ctx, size, density, rand);

    return canvas;
}

function drawGalaxies(
    ctx: CanvasRenderingContext2D,
    size: number,
    rand: () => number,
    randRange: (a: number, b: number) => number,
): void {
    // 4 galaxies matching the reference positions:
    // big warm bottom-left (NGC-253-like), edge-on lenticular right side,
    // edge-on corner bottom-right, small bluish elliptical top-mid.
    const galaxies = [
        { cx: 0.08, cy: 0.80, rx: 0.17,  ry: 0.080, angle:  0.55, warmth: 0.90, glow: 0.90 },
        { cx: 0.98, cy: 0.40, rx: 0.19,  ry: 0.014, angle: -0.62, warmth: 0.50, glow: 0.65 },
        { cx: 0.95, cy: 0.95, rx: 0.16,  ry: 0.016, angle:  0.72, warmth: 0.55, glow: 0.55 },
        { cx: 0.50, cy: 0.10, rx: 0.045, ry: 0.034, angle: -0.40, warmth: 0.10, glow: 0.40 },
    ];

    ctx.globalCompositeOperation = 'lighter';

    for (const g of galaxies) {
        const cx = g.cx * size, cy = g.cy * size;
        const rx = g.rx * size, ry = g.ry * size;
        const w = g.warmth;
        const coreR = 255;
        const coreG = Math.round(220 + 20 * (1 - w));
        const coreB = Math.round(170 + 60 * (1 - w));
        const haloR = Math.round(180 + 40 * w);
        const haloG = Math.round(160 + 40 * (1 - Math.abs(w - 0.5) * 1.6));
        const haloB = Math.round(180 + 60 * (1 - w));

        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(g.angle);

        const maxR = Math.max(rx, ry);

        // Wide faint halo (oriented oval via scaled radial gradient).
        ctx.save();
        ctx.scale(rx / maxR, ry / maxR);
        const halo = ctx.createRadialGradient(0, 0, 0, 0, 0, maxR * 1.8);
        halo.addColorStop(0,    `rgba(${haloR},${haloG},${haloB},${0.45 * g.glow})`);
        halo.addColorStop(0.25, `rgba(${haloR},${haloG},${haloB},${0.22 * g.glow})`);
        halo.addColorStop(0.55, `rgba(${haloR},${haloG},${haloB},${0.08 * g.glow})`);
        halo.addColorStop(1,    `rgba(${haloR},${haloG},${haloB},0)`);
        ctx.fillStyle = halo;
        ctx.beginPath(); ctx.arc(0, 0, maxR * 1.8, 0, Math.PI * 2); ctx.fill();
        ctx.restore();

        // Mid-disk (tighter oval, brighter).
        ctx.save();
        ctx.scale(rx / maxR, ry / maxR);
        const disk = ctx.createRadialGradient(0, 0, 0, 0, 0, maxR * 0.9);
        disk.addColorStop(0,    `rgba(${coreR},${coreG},${coreB},${0.85 * g.glow})`);
        disk.addColorStop(0.35, `rgba(${coreR},${coreG},${coreB},${0.35 * g.glow})`);
        disk.addColorStop(1,    `rgba(${coreR},${coreG},${coreB},0)`);
        ctx.fillStyle = disk;
        ctx.beginPath(); ctx.arc(0, 0, maxR * 0.9, 0, Math.PI * 2); ctx.fill();
        ctx.restore();

        // Bright tight core.
        const coreR0 = maxR * 0.20;
        const core = ctx.createRadialGradient(0, 0, 0, 0, 0, coreR0);
        core.addColorStop(0,   `rgba(255,250,235,${Math.min(1, 1.0 * g.glow)})`);
        core.addColorStop(0.5, `rgba(255,235,200,${0.55 * g.glow})`);
        core.addColorStop(1,   'rgba(255,220,180,0)');
        ctx.fillStyle = core;
        ctx.beginPath(); ctx.arc(0, 0, coreR0, 0, Math.PI * 2); ctx.fill();

        // Dust speckle inside the halo (breaks up the smooth gradient).
        const dustCount = Math.floor(rx * ry * 1.6);
        for (let i = 0; i < dustCount; i++) {
            const u = randRange(-1, 1), v = randRange(-1, 1);
            if (u * u + v * v > 1) continue;
            const dx = u * rx, dy = v * ry;
            const d = Math.sqrt(u * u + v * v);
            const a = 0.10 + 0.28 * (1 - d);
            ctx.fillStyle = `rgba(240,225,200,${a})`;
            ctx.fillRect(dx, dy, 1, 1);
        }
        ctx.restore();
    }

    ctx.globalCompositeOperation = 'source-over';
}

// P125 — shared mobile-safe defaults for the two named variants. Both
// WorldRenderer (`proc:starfield-*` URLs) and BackgroundData (legacy
// starField preset) route through this so they can't diverge. On
// `lite` (mobile auto-on / `?starfield=lite` desktop force), tile size
// halves (1024² → 512² = 4× less memory), galaxies drop from `rich`
// (the galaxy dust-speckle loop is the heaviest cost per tile), and
// densities fall to keep the visual mass roughly proportional.
export function resolveStarfieldOptions(
    variant: StarfieldVariant,
    lite: boolean,
    densityOverride?: number,
): StarfieldOptions {
    const SIZE = lite ? 512 : 1024;
    if (variant === 'rich') {
        return {
            size: SIZE,
            seed: 1337,
            includeGalaxies: !lite,
            density: densityOverride ?? (lite ? 0.30 : 1.0),
        };
    }
    return {
        size: SIZE,
        seed: 4242,
        includeGalaxies: false,
        density: densityOverride ?? (lite ? 0.08 : 0.18),
    };
}

let emptyTileCache: HTMLCanvasElement | null = null;

function makeEmptyTile(): HTMLCanvasElement {
    if (emptyTileCache) return emptyTileCache;
    const c = document.createElement('canvas');
    c.width = 16;
    c.height = 16;
    const ctx = c.getContext('2d');
    if (ctx) {
        ctx.fillStyle = '#000';
        ctx.fillRect(0, 0, 16, 16);
    }
    emptyTileCache = c;
    return c;
}

function writeTelemetry(key: string, payload: Record<string, unknown>): void {
    try {
        if (typeof localStorage === 'undefined') return;
        localStorage.setItem(`sw:p125:${key}`, JSON.stringify({ ...payload, ts: Date.now() }));
    } catch {
        // localStorage disabled / quota — best effort, never throw.
    }
}

// P125 — wraps the generator in try/catch. iOS Safari throws an
// uncatchable RangeError on canvas alloc when it crosses the per-tab
// memory cap, but we catch any throw from the canvas ops too so a
// future `OOM during fillRect` failure mode still degrades gracefully
// to a black tile instead of black-screening the whole page.
//
// `tag` identifies which variant we were generating in localStorage —
// the user can pull this off the iPhone via `__P125_STARFIELD_LOG__()`
// in Safari Web Inspector to see exactly which call OOM'd.
export function safeGenerateStarfield(opts: StarfieldOptions, tag: string): HTMLCanvasElement {
    writeTelemetry(`${tag}:start`, {
        size: opts.size,
        density: opts.density,
        galaxies: opts.includeGalaxies ?? false,
        seed: opts.seed,
    });
    const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    try {
        const c = generateStarfield(opts);
        const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
        writeTelemetry(`${tag}:success`, {
            size: opts.size,
            density: opts.density,
            galaxies: opts.includeGalaxies ?? false,
            ms: Math.round(t1 - t0),
        });
        return c;
    } catch (e) {
        const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
        const msg = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
        writeTelemetry(`${tag}:failure`, {
            size: opts.size,
            density: opts.density,
            galaxies: opts.includeGalaxies ?? false,
            ms: Math.round(t1 - t0),
            err: msg,
        });
        return makeEmptyTile();
    }
}

// P125 — user-callable telemetry dump for the iPhone debug session.
// Pull a snapshot of all start/success/failure rows so the user can
// paste it back here when they plug the phone in.
export function dumpStarfieldTelemetry(): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    if (typeof localStorage === 'undefined') return out;
    const tags: StarfieldVariant[] = ['rich', 'lo'];
    const phases = ['start', 'success', 'failure'];
    for (const t of tags) {
        for (const p of phases) {
            const key = `sw:p125:${t}:${p}`;
            try {
                const v = localStorage.getItem(key);
                if (v) out[`${t}:${p}`] = JSON.parse(v);
            } catch {
                // skip unreadable entry
            }
        }
    }
    return out;
}

if (typeof window !== 'undefined') {
    (window as unknown as { __P125_STARFIELD_LOG__?: () => Record<string, unknown> })
        .__P125_STARFIELD_LOG__ = (): Record<string, unknown> => {
            const snap = dumpStarfieldTelemetry();
            // eslint-disable-next-line no-console
            console.log('[P125] starfield telemetry', snap);
            return snap;
        };
}

function drawStars(
    ctx: CanvasRenderingContext2D,
    size: number,
    density: number,
    rand: () => number,
): void {
    // Reference @256² → ~700 visible stars in lo-dens, ~1100 in hi-dens.
    const baseCount = Math.floor((size * size / (256 * 256)) * 1100 * density);

    const pickStarColor = (): [number, number, number] => {
        const r = rand();
        if (r < 0.06) return [255, Math.floor(210 + rand() * 30), Math.floor(150 + rand() * 50)];        // warm
        if (r < 0.12) return [Math.floor(180 + rand() * 50), Math.floor(210 + rand() * 30), 255];        // cool
        if (r < 0.16) return [Math.floor(180 + rand() * 30), Math.floor(160 + rand() * 30), Math.floor(140 + rand() * 30)]; // amber dust
        const w = Math.floor(220 + rand() * 35);
        return [w, w, Math.min(255, w + Math.floor(rand() * 12))];                                       // near-white
    };

    const pickBrightness = (): number => {
        const u = rand();
        if (u < 0.30) return 0.15 + Math.pow(rand(), 2.0) * 0.30; // faint tail
        if (u < 0.95) return 0.45 + Math.pow(rand(), 1.4) * 0.45; // mid pop
        return 0.85 + Math.pow(rand(), 1.0) * 0.15;                // bright pop
    };

    const pickSize = (): number => {
        const u = rand();
        if (u < 0.85) return 1;
        if (u < 0.99) return 2;
        return 3 + Math.floor(rand() * 2);
    };

    ctx.globalCompositeOperation = 'lighter';

    for (let i = 0; i < baseCount; i++) {
        const x = rand() * size;
        const y = rand() * size;
        const [cr, cg, cb] = pickStarColor();
        const b = pickBrightness();
        const sz = pickSize();
        const a = Math.min(1, b);

        if (sz === 1) {
            ctx.fillStyle = `rgba(${cr},${cg},${cb},${a})`;
            ctx.fillRect(Math.floor(x), Math.floor(y), 1, 1);
        } else if (sz === 2) {
            const cxp = Math.floor(x), cyp = Math.floor(y);
            ctx.fillStyle = `rgba(${cr},${cg},${cb},${a})`;
            ctx.fillRect(cxp, cyp, 1, 1);
            ctx.fillStyle = `rgba(${cr},${cg},${cb},${a * 0.5})`;
            ctx.fillRect(cxp + 1, cyp, 1, 1);
            ctx.fillRect(cxp, cyp + 1, 1, 1);
            ctx.fillRect(cxp + 1, cyp + 1, 1, 1);
        } else {
            const cxp = Math.floor(x), cyp = Math.floor(y);
            const haloR = sz * 1.3;
            const grad = ctx.createRadialGradient(x, y, 0, x, y, haloR);
            grad.addColorStop(0,   `rgba(${cr},${cg},${cb},${a * 0.55})`);
            grad.addColorStop(0.4, `rgba(${cr},${cg},${cb},${a * 0.18})`);
            grad.addColorStop(1,   `rgba(${cr},${cg},${cb},0)`);
            ctx.fillStyle = grad;
            ctx.beginPath(); ctx.arc(x, y, haloR, 0, Math.PI * 2); ctx.fill();
            ctx.fillStyle = `rgba(${cr},${cg},${cb},${Math.min(1, a + 0.15)})`;
            ctx.fillRect(cxp, cyp, sz >= 4 ? 2 : 1, sz >= 4 ? 2 : 1);
        }
    }

    ctx.globalCompositeOperation = 'source-over';
}
