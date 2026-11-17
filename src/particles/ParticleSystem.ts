import { SparkBurst } from "./SparkEmitter";
import { SparkStageConfig } from "./SparkConfig";
import { SmokeStageConfig } from "./SmokeConfig";
import { HSLColor } from "../utils/HSLColor";
import { clamp } from "../utils/Utils";
import { isLowPerfMobile } from "../runtime/PerfFlags";

// P062 — auto-set the spark-disable flag from the URL param so the user
// just adds `&nosparks=1` to the page URL. Also queryable in DevTools as
// `window.__SWAYTRACE_NOSPARKS__` to toggle mid-session.
if (typeof window !== 'undefined') {
    try {
        const p = new URLSearchParams(window.location.search);
        if (p.get('nosparks') === '1') {
            (window as unknown as { __SWAYTRACE_NOSPARKS__?: boolean }).__SWAYTRACE_NOSPARKS__ = true;
        }
    } catch (_) { /* ignore */ }
}

interface Particle {
    x: number;
    y: number;
    vx: number;
    vy: number;
    size: number;
    ageMs: number;
    ttlMs: number;
    h: number;
    s: number;
    b: number;
    a0: number;
    dragPerSecond: number;
    followFactor: number;
    active: boolean;
    type: 'spark' | 'smoke';
    composite: GlobalCompositeOperation | null;
    growthRate: number;
    anisotropy: number;
    turbulenceAmp: number;
    turbulenceFreq: number;
    swirlPerSecond: number;
    noisePhase: number;
}

interface ViewRect {
    x: number;
    y: number;
    w: number;
    h: number;
}

export class ParticleSystem {
    private particles: Particle[] = [];
    private maxParticles: number = 2000;
    private maxPerPlayer: number = 150;
    private playerParticleCounts: Map<string, number> = new Map();
    // Incremented when a particle goes active, decremented when it
    // expires. Replaces the per-burst `particles.filter(p =&gt; p.active)`
    // scan that the audit flagged — that was 2000 iterations per burst
    // call (every drift stamp, every collision, every remote sync).
    private activeCount: number = 0;
    // P063 — color-bucket cache for the spark draw pass. Kept across
    // frames so we don't allocate a fresh Map / bucket objects every
    // frame; lists are cleared in-place at the top of each draw. Map
    // entries persist forever (max ~57600 keys, in practice ~30-60
    // bucket structures live across a typical drive) — small enough
    // memory footprint that pruning isn't worth the bookkeeping.
    private _sparkBuckets: Map<number, { css: string; list: Particle[] }> = new Map();

    constructor(maxParticles: number = 2000, maxPerPlayer: number = 150) {
        this.maxParticles = maxParticles;
        this.maxPerPlayer = maxPerPlayer;
        
        // Pre-allocate particle pool
        for (let i = 0; i < maxParticles; i++) {
            this.particles.push({
                x: 0, y: 0, vx: 0, vy: 0, size: 1,
                ageMs: 0, ttlMs: 1000, h: 0, s: 0, b: 0, a0: 1,
                dragPerSecond: 0.7, followFactor: 0.1, active: false,
                type: 'spark', composite: null, growthRate: 0, anisotropy: 1,
                turbulenceAmp: 0, turbulenceFreq: 0, swirlPerSecond: 0, noisePhase: 0
            });
        }
    }

    spawnFromBurst(burst: SparkBurst, stageResolver: (stageId: string) => SparkStageConfig | SmokeStageConfig | null, player: any, playerId?: string): void {
        // P120 — on low-perf mobile we cut the allocator at the source.
        // Skipping just draw() still ages all alive particles each
        // frame; skipping spawn here means the pool stays empty and the
        // hot allocator (HSLColor + stage.style() + per-particle assigns)
        // never runs. This is what was OOMing iOS Safari under drift.
        if (isLowPerfMobile()) return;
        const stage = stageResolver(burst.stageId);
        if (!stage) return;

        const isSmoke = isSmokeStage(stage);
        const renderType = isSmoke ? 'smoke' : stage.render || 'spark';

        // Check per-player limits
        if (playerId) {
            const currentCount = this.playerParticleCounts.get(playerId) || 0;
            if (currentCount >= this.maxPerPlayer) {
                // Reduce burst count if over limit
                burst.count = Math.floor(burst.count * 0.5);
            }
        }

        // Check global limits (incremental counter — was a 2000-element
        // array scan per burst call, audit flagged as a hot path).
        if (this.activeCount >= this.maxParticles) {
            // Shorten TTL and reduce count
            burst.ttlMs = Math.floor(burst.ttlMs * 0.7);
            burst.count = Math.floor(burst.count * 0.5);
        }

        // Initialize PRNG with burst seed
        const rng = this.mulberry32(burst.seed);

        const sampleRange = (range: [number, number]) => range[0] + rng() * (range[1] - range[0]);

        // Spawn particles
        for (let i = 0; i < burst.count; i++) {
            const particle = this.getInactiveParticle();
            if (!particle) break;

            // Sample properties using deterministic RNG
            const speed = sampleRange(stage.speedRange);
            const spreadRad = (stage.spreadDeg * Math.PI / 180);
            const angleOffset = (rng() - 0.5) * spreadRad;
            const jitterOffset = (rng() - 0.5) * stage.jitter;
            const angle = burst.dirAngle + angleOffset + jitterOffset;

            const sampledSize = sampleRange(stage.sizeRange);
            const size = renderType === 'smoke' ? sampledSize : 1 + sampledSize; // No bump for smoke
            const ttl = sampleRange(stage.ttlRangeMs);

            // Get color from stage style using real player data and progress
            const color = stage.style(player, burst.progress, burst.targetTag);

            // Sample smoke-specific properties
            const growthRate = isSmoke ? sampleRange(stage.growthRange) : 0;
            const anisotropy = isSmoke ? sampleRange(stage.anisotropyRange) : 1;
            const turbulenceAmp = isSmoke ? sampleRange(stage.turbulenceAmpRange) : 0;
            const turbulenceFreq = isSmoke ? sampleRange(stage.turbulenceFreqRange) : 0;
            const swirlPerSecond = isSmoke ? sampleRange(stage.swirlPerSecondRange) : 0;
            
            // Initialize particle
            particle.x = burst.x;
            particle.y = burst.y;
            particle.vx = Math.cos(angle) * speed;
            particle.vy = Math.sin(angle) * speed;
            particle.size = size;
            particle.ageMs = 0;
            particle.ttlMs = renderType === 'smoke' ? Math.min(ttl, 3000) : Math.min(ttl, 1500);
            particle.h = color.h;
            particle.s = color.s;
            particle.b = color.b;
            particle.a0 = color.a || 1.0;
            particle.dragPerSecond = stage.dragPerSecond;
            particle.followFactor = stage.followFactor;
            particle.type = renderType;
            particle.composite = isSmoke ? stage.composite : null;
            particle.growthRate = growthRate;
            particle.anisotropy = anisotropy;
            particle.turbulenceAmp = turbulenceAmp;
            particle.turbulenceFreq = turbulenceFreq;
            particle.swirlPerSecond = swirlPerSecond;
            particle.noisePhase = rng() * Math.PI * 2;
            if (!particle.active) this.activeCount++;
            particle.active = true;
        }

        // Update player particle count
        // (continues below — left intact)
        if (playerId) {
            const newCount = (this.playerParticleCounts.get(playerId) || 0) + burst.count;
            this.playerParticleCounts.set(playerId, newCount);
        }
    }

    /**
     * E21.3 — one-shot pickup burst at (x, y). Spawns 40-60 sparks
     * radially + 15-25 smoke puffs with slight upward bias. Bypasses
     * the score-based StageRegistry (this burst is event-driven, not
     * player-state-driven) and writes directly into the particle pool.
     * Respects the global pool cap; if the pool is full, the burst is
     * truncated (no overflow, no GC spike).
     *
     * P068 — `carVx`/`carVy` are the picker's velocity at pickup time;
     * particles inherit a fraction of it so the burst "travels with"
     * the car (water-barrel through-driving feel). Without this the
     * +10 boost left the burst behind the screen instantly.
     */
    spawnPickupBurst(x: number, y: number, carVx: number = 0, carVy: number = 0): void {
        if (isLowPerfMobile()) return; // P120 — no allocator on mobile.
        // P068/P069 — `carVx`/`carVy` are world-units-per-second (caller
        // derived from position delta, not Car.velocity which is in
        // internal units). Particles inherit a big fraction so the burst
        // visibly travels with the car. Reduced the radial scatter so
        // the inherited direction dominates the visual.
        const SPARK_MOMENTUM = 0.8;   // user-specified ~80%
        const SMOKE_MOMENTUM = 0.7;
        const sparkInheritVx = carVx * SPARK_MOMENTUM;
        const sparkInheritVy = carVy * SPARK_MOMENTUM;
        const smokeInheritVx = carVx * SMOKE_MOMENTUM;
        const smokeInheritVy = carVy * SMOKE_MOMENTUM;
        // Sparks — fast outward radial, warm warm warm.
        const sparkCount = 40 + Math.floor(Math.random() * 21); // 40..60
        for (let i = 0; i < sparkCount; i++) {
            const p = this.getInactiveParticle();
            if (!p) break;
            const angle = (i / sparkCount) * Math.PI * 2 + (Math.random() - 0.5) * 0.6;
            const speed = 90 + Math.random() * 140;
            p.x = x; p.y = y;
            p.vx = Math.cos(angle) * speed + sparkInheritVx;
            p.vy = Math.sin(angle) * speed + sparkInheritVy;
            p.size = 2 + Math.random() * 1.5;
            p.ageMs = 0;
            p.ttlMs = 400 + Math.floor(Math.random() * 350);
            p.h = 40 + Math.random() * 15;  // golden warm
            p.s = 100;
            p.b = 72 + Math.random() * 18;
            p.a0 = 0.9;
            p.dragPerSecond = 0.35;
            p.followFactor = 0;
            p.type = 'spark';
            p.composite = null;
            p.growthRate = 0;
            p.anisotropy = 1;
            p.turbulenceAmp = 0;
            p.turbulenceFreq = 0;
            p.swirlPerSecond = 0;
            p.noisePhase = 0;
            if (!p.active) this.activeCount++;
            p.active = true;
        }
        // Smoke — slower, slight upward bias.
        const smokeCount = 15 + Math.floor(Math.random() * 11); // 15..25
        for (let i = 0; i < smokeCount; i++) {
            const p = this.getInactiveParticle();
            if (!p) break;
            const angle = (i / smokeCount) * Math.PI * 2 + Math.random() * 0.3;
            const speed = 18 + Math.random() * 26;
            p.x = x; p.y = y;
            p.vx = Math.cos(angle) * speed + smokeInheritVx;
            p.vy = Math.sin(angle) * speed - 25 + smokeInheritVy;
            p.size = 10 + Math.random() * 10;
            p.ageMs = 0;
            p.ttlMs = 1200 + Math.floor(Math.random() * 500);
            p.h = 38;
            p.s = 28;
            p.b = 82;
            p.a0 = 0.55;
            p.dragPerSecond = 0.85;
            p.followFactor = 0;
            p.type = 'smoke';
            p.composite = 'source-over';
            p.growthRate = 28;
            p.anisotropy = 1;
            p.turbulenceAmp = 0;
            p.turbulenceFreq = 0;
            p.swirlPerSecond = 0;
            p.noisePhase = Math.random() * Math.PI * 2;
            if (!p.active) this.activeCount++;
            p.active = true;
        }
    }

    /** Drop every live particle (used when a different track is loaded). */
    clear(): void {
        for (const particle of this.particles) particle.active = false;
        this.activeCount = 0;
        this.playerParticleCounts.clear();
    }

    update(dtMs: number, carVelNearFn?: (x: number, y: number) => { vx: number, vy: number } | null, viewRect?: ViewRect): void {
        const dtSec = dtMs / 1000;
        const margin = 100; // Cull margin

        // Reset player counts
        this.playerParticleCounts.clear();

        for (const particle of this.particles) {
            if (!particle.active) continue;

            // Age the particle
            particle.ageMs += dtMs;
            if (particle.ageMs >= particle.ttlMs) {
                particle.active = false;
                this.activeCount = Math.max(0, this.activeCount - 1);
                continue;
            }

            // Cull particles outside view
            if (viewRect) {
                if (particle.x < viewRect.x - margin || 
                    particle.x > viewRect.x + viewRect.w + margin ||
                    particle.y < viewRect.y - margin || 
                    particle.y > viewRect.y + viewRect.h + margin) {
                    continue; // Skip update but keep active for when it comes back into view
                }
            }

            // Apply drag
            const dragFactor = Math.pow(particle.dragPerSecond, dtSec);
            particle.vx *= dragFactor;
            particle.vy *= dragFactor;

            // Apply follow advection
            if (carVelNearFn && particle.followFactor > 0) {
                const carVel = carVelNearFn(particle.x, particle.y);
                if (carVel) {
                    const followStrength = particle.followFactor * dtSec;
                    particle.vx += (carVel.vx - particle.vx) * followStrength;
                    particle.vy += (carVel.vy - particle.vy) * followStrength;
                }
            }

            // Apply smoke-specific effects
            if (particle.type === 'smoke') {
                // Apply swirl
                if (particle.swirlPerSecond > 0) {
                    const swirlAngle = particle.swirlPerSecond * dtSec * 0.25; // subtle factor
                    const cos = Math.cos(swirlAngle);
                    const sin = Math.sin(swirlAngle);
                    const newVx = particle.vx * cos - particle.vy * sin;
                    const newVy = particle.vx * sin + particle.vy * cos;
                    particle.vx = newVx;
                    particle.vy = newVy;
                }

                // Apply turbulence
                if (particle.turbulenceAmp > 0 && particle.turbulenceFreq > 0) {
                    particle.noisePhase += particle.turbulenceFreq * dtSec;
                    const turbX = Math.sin(particle.noisePhase) * particle.turbulenceAmp * dtSec;
                    const turbY = Math.cos(particle.noisePhase * 1.3) * particle.turbulenceAmp * dtSec;
                    particle.x += turbX;
                    particle.y += turbY;
                }

                // Apply growth
                if (particle.growthRate > 0) {
                    particle.size += particle.growthRate * dtSec;
                }
            }

            // Update position
            particle.x += particle.vx * dtSec;
            particle.y += particle.vy * dtSec;
        }
    }

    /**
     * P053 — returns timing + drawn counts for the smoke + spark passes
     * so WorldRenderer can emit them via live-debug. Cost when the
     * caller doesn't read the return is just a few extra adds + 2
     * `performance.now()` reads per pass.
     */
    draw(ctx: CanvasRenderingContext2D, viewRect?: ViewRect): { smokeMs: number; smokeDrawn: number; sparkMs: number; sparkDrawn: number; total: number } {
        ctx.save();

        // P120 — low-perf mobile skips BOTH spark and smoke draws (and
        // their per-frame allocations). Per the perfRunStart capture
        // these were the largest steady-state cost: sparks 0.27 ms / 707
        // per-frame on M4, smoke 0.12 ms / 132 per-frame; on iPhone 13
        // Pro that scales to ~1.5 ms which alone runs the spark
        // allocator past iOS Safari's per-tab memory budget under
        // sustained drifting.
        if (isLowPerfMobile()) {
            ctx.restore();
            return { smokeMs: 0, smokeDrawn: 0, sparkMs: 0, sparkDrawn: 0, total: 0 };
        }

        // E18.4 perf — viewport cull. Smoke particles allocate a fresh
        // radial gradient + 3 HSLColor objects per draw, so paying for
        // off-screen particles dominated frame time (avg 1.2 ms, 12.5 ms
        // spikes per session log). Cull margin matches update().
        const cullMargin = 200;
        const cullMinX = viewRect ? viewRect.x - cullMargin : -Infinity;
        const cullMaxX = viewRect ? viewRect.x + viewRect.w + cullMargin : Infinity;
        const cullMinY = viewRect ? viewRect.y - cullMargin : -Infinity;
        const cullMaxY = viewRect ? viewRect.y + viewRect.h + cullMargin : Infinity;

        // Pass 1: Draw smoke particles with source-over
        const tSmoke = performance.now();
        let smokeDrawn = 0;
        ctx.globalCompositeOperation = 'source-over';
        for (const particle of this.particles) {
            if (!particle.active || particle.type !== 'smoke') continue;
            if (particle.x < cullMinX || particle.x > cullMaxX
                || particle.y < cullMinY || particle.y > cullMaxY) continue;

            const ageRatio = particle.ageMs / particle.ttlMs;
            let alpha: number;

            // Apply alpha profile for smoke (tail profile)
            if (ageRatio < 0.15) {
                alpha = particle.a0 * (ageRatio / 0.15);
            } else {
                alpha = particle.a0 * ((1 - ageRatio) * 0.9 + 0.1);
            }

            if (alpha <= 0.01) continue;

            // Draw smoke as elliptical radial gradient
            this.drawSmokeParticle(ctx, particle, alpha);
            smokeDrawn++;
        }
        const smokeMs = performance.now() - tSmoke;

        // Pass 2: Draw spark particles.
        // P055 — was 'overlay'; switched to 'source-over' so spark cost
        // doesn't read+blend the underlying pixels (overlay was making
        // sparks 2.7× more expensive on the mountain track via the
        // painted scene complexity beneath). Revert this one line if
        // the look is too flat.
        // P062 — `?nosparks=1` (or window.__SWAYTRACE_NOSPARKS__ = true
        // in DevTools) skips this pass entirely. A/B toggle so the user
        // can compare framerate feel with and without spark draws.
        const skipSparks = typeof window !== 'undefined'
            && (window as unknown as { __SWAYTRACE_NOSPARKS__?: boolean }).__SWAYTRACE_NOSPARKS__;
        const tSpark = performance.now();
        let sparkDrawn = 0;
        if (skipSparks) {
            ctx.restore();
            return { smokeMs, smokeDrawn, sparkMs: 0, sparkDrawn: 0, total: smokeMs };
        }
        ctx.globalCompositeOperation = 'source-over';

        // P063 — color-batched spark draw. Per-spark math is unchanged
        // (alpha + brightness ease) but instead of allocating a fresh
        // HSLColor, formatting toCSS, and assigning fillStyle on every
        // single spark (~1000/frame × ~1.5µs CSS-parse cost = ~1.5ms),
        // sparks are bucketed by quantized colour. Each bucket sets
        // fillStyle ONCE then fillRects every spark in it.
        //
        // Bucket dimensions: H=24 × S=10 × B=12 × A=20 = 57600 possible
        // keys; practical per-frame count is 30-60 (sparks tend to
        // cluster around a few base colours). Key encoded as a single
        // integer for Map-friendliness.
        const H_STEP = 360 / 24;   // 15° per hue bucket
        const S_STEP = 100 / 10;   // 10% per sat bucket
        const B_STEP = 100 / 12;   // ~8.3% per brightness bucket
        const A_BUCKETS = 20;      // 0.05 per alpha bucket
        const buckets = this._sparkBuckets;
        // Reset bucket lists in-place to avoid per-frame Map alloc.
        // (Lists are kept around across frames; cap unused growth by
        // never letting any single bucket exceed the active spark pool.)
        for (const bucket of buckets.values()) bucket.list.length = 0;

        for (const particle of this.particles) {
            if (!particle.active || particle.type !== 'spark') continue;
            if (particle.x < cullMinX || particle.x > cullMaxX
                || particle.y < cullMinY || particle.y > cullMaxY) continue;

            // Calculate alpha based on age (with minimum for visibility)
            const ageRatio = particle.ageMs / particle.ttlMs;
            const alpha = Math.max(0.25, particle.a0 * (1 - ageRatio));

            if (alpha <= 0.01) continue; // Skip nearly transparent particles

            // Ease-in/out brightness
            let brightnessMult = 1;
            if (ageRatio < 0.2) {
                brightnessMult = ageRatio / 0.2; // Ease in
            } else if (ageRatio > 0.8) {
                brightnessMult = (1 - ageRatio) / 0.2; // Ease out
            }

            const finalB = particle.b * brightnessMult;
            // Clamp before quantizing so the integer indices stay in
            // their declared ranges (a malformed source colour can't
            // push us into a bucket outside the maps above).
            const hIdx = Math.min(23, Math.max(0, Math.floor((((particle.h % 360) + 360) % 360) / H_STEP)));
            const sIdx = Math.min(9, Math.max(0, Math.floor(particle.s / S_STEP)));
            const bIdx = Math.min(11, Math.max(0, Math.floor(finalB / B_STEP)));
            const aIdx = Math.min(A_BUCKETS - 1, Math.max(0, Math.floor(alpha * A_BUCKETS)));
            const key = hIdx + sIdx * 24 + bIdx * 24 * 10 + aIdx * 24 * 10 * 12;

            let bucket = buckets.get(key);
            if (!bucket) {
                // Bucket-center color as the representative — averages
                // out the quantization error so sparks near the edge of
                // their bucket aren't biased low.
                const hMid = hIdx * H_STEP + H_STEP / 2;
                const sMid = sIdx * S_STEP + S_STEP / 2;
                const bMid = bIdx * B_STEP + B_STEP / 2;
                const aMid = (aIdx + 0.5) / A_BUCKETS;
                bucket = { css: new HSLColor(hMid, sMid, bMid, aMid).toCSS(), list: [] };
                buckets.set(key, bucket);
            }
            bucket.list.push(particle);
            sparkDrawn++;
        }

        // Draw pass — one fillStyle assignment per bucket, fillRect per
        // spark within. fillRect itself is the irreducible cost.
        for (const bucket of buckets.values()) {
            if (bucket.list.length === 0) continue;
            ctx.fillStyle = bucket.css;
            for (const p of bucket.list) {
                const halfSize = p.size / 2;
                ctx.fillRect(p.x - halfSize, p.y - halfSize, p.size, p.size);
            }
        }

        const sparkMs = performance.now() - tSpark;

        ctx.restore(); // Restore composite operation
        return { smokeMs, smokeDrawn, sparkMs, sparkDrawn, total: smokeMs + sparkMs };
    }

    // Pre-baked unit-alpha smoke sprite cache, keyed by quantized
    // (h, s, b). Each sprite is a 128×128 canvas with the same 3-stop
    // radial gradient the old per-frame `createRadialGradient` built —
    // but built ONCE per colour, never per particle per frame. Draw-time
    // alpha is applied via ctx.globalAlpha so per-particle fade still
    // works smoothly. Smoke colours are a small set (drift / boost /
    // crash), so this map maxes out at a handful of entries.
    private readonly smokeSpriteCache = new Map<string, HTMLCanvasElement>();
    private static readonly SMOKE_SPRITE_SIZE = 128;

    private getSmokeSprite(h: number, s: number, b: number): HTMLCanvasElement {
        // Quantize keys to one decimal so floating-point jitter doesn't
        // explode the cache (drift smoke can have tiny per-stamp HSL
        // variations from emitter config).
        const key = `${h.toFixed(1)}_${s.toFixed(1)}_${b.toFixed(1)}`;
        const cached = this.smokeSpriteCache.get(key);
        if (cached) return cached;
        const SIZE = ParticleSystem.SMOKE_SPRITE_SIZE;
        const canvas = document.createElement('canvas');
        canvas.width = SIZE;
        canvas.height = SIZE;
        const sctx = canvas.getContext('2d');
        if (!sctx) return canvas;
        const cx = SIZE / 2, cy = SIZE / 2, r = SIZE / 2;
        const grad = sctx.createRadialGradient(cx, cy, 0, cx, cy, r);
        // Same colour stops as the old per-frame builder, baked at
        // alpha=1.0 reference; runtime globalAlpha scales uniformly.
        grad.addColorStop(0.0, new HSLColor(h, s, b, 0.6).toCSS());
        grad.addColorStop(0.5, new HSLColor(h, s, b, 0.35).toCSS());
        grad.addColorStop(1.0, new HSLColor(h, s, b, 0).toCSS());
        sctx.fillStyle = grad;
        sctx.fillRect(0, 0, SIZE, SIZE);
        this.smokeSpriteCache.set(key, canvas);
        return canvas;
    }

    private drawSmokeParticle(ctx: CanvasRenderingContext2D, particle: Particle, alpha: number): void {
        const sprite = this.getSmokeSprite(particle.h, particle.s, particle.b);
        const SIZE = ParticleSystem.SMOKE_SPRITE_SIZE;
        const velAngle = Math.atan2(particle.vy, particle.vx);
        // Map particle.size (= radius in original arc()) onto the sprite
        // (which has radius SIZE/2 baked at unit scale).
        const scale = (particle.size * 2) / SIZE;

        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.translate(particle.x, particle.y);
        ctx.rotate(velAngle);
        ctx.scale(particle.anisotropy * scale, scale);
        ctx.drawImage(sprite, -SIZE / 2, -SIZE / 2);
        ctx.restore();
    }

    private getInactiveParticle(): Particle | null {
        for (const particle of this.particles) {
            if (!particle.active) return particle;
        }
        return null;
    }

    // Simple deterministic PRNG (mulberry32)
    private mulberry32(seed: number): () => number {
        return function() {
            let t = seed += 0x6D2B79F5;
            t = Math.imul(t ^ t >>> 15, t | 1);
            t ^= t + Math.imul(t ^ t >>> 7, t | 61);
            return ((t ^ t >>> 14) >>> 0) / 4294967296;
        };
    }

    getActiveParticleCount(): number {
        return this.activeCount;
    }
}

function isSmokeStage(stage: SparkStageConfig | SmokeStageConfig): stage is SmokeStageConfig {
    return (stage as SmokeStageConfig).composite !== undefined;
}
