/**
 * E35.2 — street-lamp pass — extracted verbatim from WorldRenderer.
 *
 * Owns four methods:
 *   - drawStreetLamps: lamp sprites (the bulb body) per-frame.
 *   - drawStreetLampShadows: cast lamp ground-shadows during day.
 *   - drawStreetLampsAtLayer: per-layer dispatch for the bulb pass.
 *   - drawStreetLampShadowsAtLayer: per-layer dispatch for shadows.
 *
 * Pure code move (E35.2). `this.field` calls route to `this.s.field`
 * (a typed-`any` back-ref to WorldRenderer).
 */
import type Track from '../components/Playfield/Track';
import { HEIGHT_PER_LAYER } from './geometry';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type WR = any;

// P126 — glow color stops never change; only globalAlpha varies per
// frame, so the radial gradient can be baked once per radius.
const GLOW_R = 255, GLOW_G = 220, GLOW_B = 150;
// Bake at 2× world resolution so parallax-scaled draws stay soft.
const GLOW_SPRITE_SCALE = 2;

export class StreetLampRenderer {
    private glowSprites = new Map<number, HTMLCanvasElement>();

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    constructor(private wr: any) {}

    private getGlowSprite(radius: number): HTMLCanvasElement {
        const cached = this.glowSprites.get(radius);
        if (cached) return cached;
        const size = Math.ceil(radius * 2 * GLOW_SPRITE_SCALE);
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const sctx = canvas.getContext('2d');
        if (sctx) {
            const c = size / 2;
            const grad = sctx.createRadialGradient(c, c, 0, c, c, radius * GLOW_SPRITE_SCALE);
            grad.addColorStop(0, `rgb(${GLOW_R}, ${GLOW_G}, ${GLOW_B})`);
            grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
            sctx.fillStyle = grad;
            sctx.fillRect(0, 0, size, size);
        }
        this.glowSprites.set(radius, canvas);
        return canvas;
    }

    private get s(): WR {
        return this.wr as unknown as WR;
    }

    drawStreetLamps(
        ctx: CanvasRenderingContext2D,
        lamps: readonly import('../decor/streetLamps').StreetLamp[],
        nightStrength: number,
        worldScale: number,
        canvasW: number,
        canvasH: number,
        carPivotX: number,
        carPivotY: number,
    ): void {
        const CAMERA_HEIGHT_LAMPS = 20;
        const MAX_FACTOR_LAMPS = 10;
        for (const lamp of lamps) {
            // Parallax fudge for the local-player bulb-pass. Use the lamp's
            // SPRITE layer (= roadLayer + 1) so it matches the per-layer
            // composite that draws it.
            const distance = CAMERA_HEIGHT_LAMPS - (lamp.roadLayer + 1);
            const minDistance = CAMERA_HEIGHT_LAMPS / MAX_FACTOR_LAMPS;
            const f = distance < minDistance ? MAX_FACTOR_LAMPS : CAMERA_HEIGHT_LAMPS / distance;
            const k = worldScale * f;
            ctx.save();
            ctx.setTransform(
                k, 0, 0, k,
                Math.floor(canvasW / 2 - carPivotX * k),
                Math.floor(canvasH / 2 - carPivotY * k),
            );
            // Post: thin dark rectangle from lamp.y to lamp.y - bulbHeight.
            ctx.fillStyle = 'rgb(35, 35, 40)';
            ctx.fillRect(lamp.x - 1, lamp.y - lamp.bulbHeight, 2, lamp.bulbHeight);
            // Cap arm reaching out over the road (small horizontal stub).
            const armSign = lamp.y > 0 ? -1 : 1; // points toward road centre
            ctx.fillRect(lamp.x, lamp.y - lamp.bulbHeight, armSign * 6, 1.5);
            // Bulb: blends from dark grey (day) → warm yellow (night).
            const dayR = 90, dayG = 90, dayB = 95;
            const nightR = 255, nightG = 220, nightB = 150;
            const t = Math.max(0, Math.min(1, nightStrength));
            const r = dayR + (nightR - dayR) * t;
            const g = dayG + (nightG - dayG) * t;
            const b = dayB + (nightB - dayB) * t;
            ctx.fillStyle = `rgb(${r | 0}, ${g | 0}, ${b | 0})`;
            ctx.beginPath();
            ctx.arc(lamp.x + armSign * 6, lamp.y - lamp.bulbHeight, 2.6, 0, Math.PI * 2);
            ctx.fill();
            if (t > 0.1) {
                // Soft additive bulb glow — small radius, doesn't try to
                // be the real light spill (that's the PointLightGL bake).
                ctx.save();
                ctx.globalCompositeOperation = 'lighter';
                ctx.globalAlpha = 0.55 * t;
                const glowR = 14;
                ctx.drawImage(
                    this.getGlowSprite(glowR),
                    lamp.x + armSign * 6 - glowR, lamp.y - lamp.bulbHeight - glowR,
                    glowR * 2, glowR * 2,
                );
                ctx.restore();
            }
            ctx.restore();
        }
    }


    drawStreetLampShadows(
        ctx: CanvasRenderingContext2D,
        lamps: readonly import('../decor/streetLamps').StreetLamp[],
        light: { angle: number; elevation: number },
        nightStrength: number,
    ): void {
        // P120 — lamp shadows stay on for everyone; mobile-perf=low
        // now only cuts the per-frame allocator-heavy stuff (sparks +
        // smoke). User flagged lamp shadows as core eye-candy.
        const dayFactor = Math.max(0, 1 - nightStrength);
        if (dayFactor < 0.05) return;
        const lightAngle = light.angle * Math.PI / 180;
        const lightElevation = Math.max(0.1, Math.min(1, light.elevation));
        const sx = Math.sin(lightAngle) / lightElevation;
        const sy = -Math.cos(lightAngle) / lightElevation;
        ctx.save();
        ctx.globalCompositeOperation = 'multiply';
        ctx.globalAlpha = 0.35 * dayFactor;
        ctx.lineCap = 'round';
        for (const lamp of lamps) {
            const armSign = lamp.y > 0 ? -1 : 1;
            const baseX = lamp.x;
            const baseY = lamp.y;
            // P100 — visible-sprite mast height (see drawStreetLampShadowsAtLayer).
            const bulbZ = lamp.bulbHeight + (lamp.roadLayer + 1) * HEIGHT_PER_LAYER;
            const shadowX = baseX + armSign * 6 + sx * bulbZ;
            const shadowY = baseY - lamp.bulbHeight + sy * bulbZ;
            ctx.strokeStyle = 'rgb(20, 20, 20)';
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.moveTo(baseX, baseY);
            ctx.lineTo(shadowX, shadowY);
            ctx.stroke();
        }
        ctx.restore();
    }


    drawStreetLampsAtLayer(
        ctx: CanvasRenderingContext2D,
        lamps: readonly import('../decor/streetLamps').StreetLamp[],
        layer: number,
        nightStrength: number,
        // S44.3 — the GL chain renders posts (source-over batch) and
        // glows (lighter batch) into separately-tagged scratches so
        // the additive glow composites against the real frame.
        part: 'all' | 'posts' | 'glow' = 'all',
    ): void {
        const dayR = 90, dayG = 90, dayB = 95;
        const nightR = 255, nightG = 220, nightB = 150;
        const t = Math.max(0, Math.min(1, nightStrength));
        const r = (dayR + (nightR - dayR) * t) | 0;
        const g = (dayG + (nightG - dayG) * t) | 0;
        const b = (dayB + (nightB - dayB) * t) | 0;
        const bulbFill = `rgb(${r}, ${g}, ${b})`;
        // E27 — clearly recognisable streetlight at game scale. The
        // visual post height is decoupled from lamp.bulbHeight (which
        // is used by the LIGHTING physics — keeping it small keeps
        // shadows soft). Post 5w x 60h, arm 25 long, bulb r=12,
        // glow out to 60u.
        const VIS_POST_H = 60;
        const VIS_POST_W = 5;
        const VIS_ARM_LEN = 25;
        const VIS_ARM_W = 5;
        const VIS_BULB_R = 12;
        const VIS_GLOW_R = 60;
        for (const lamp of lamps) {
            // Lamp post draws during the (roadLayer + 1) iteration so it
            // visually sits atop its road surface and covers same-layer cars.
            if (lamp.roadLayer + 1 !== layer) continue;
            const armSign = lamp.y > 0 ? -1 : 1;
            const bulbCx = lamp.x + armSign * VIS_ARM_LEN;
            const bulbCy = lamp.y - VIS_POST_H;
            if (part !== 'glow') {
                // Post: thin dark rectangle from lamp.y upward.
                ctx.fillStyle = 'rgb(35, 35, 40)';
                ctx.fillRect(lamp.x - VIS_POST_W / 2, lamp.y - VIS_POST_H, VIS_POST_W, VIS_POST_H);
                // Arm reaching toward road centre.
                ctx.fillRect(lamp.x, lamp.y - VIS_POST_H, armSign * VIS_ARM_LEN, VIS_ARM_W);
                // Bulb.
                ctx.fillStyle = bulbFill;
                ctx.beginPath();
                ctx.arc(bulbCx, bulbCy, VIS_BULB_R, 0, Math.PI * 2);
                ctx.fill();
                // Dark bulb housing edge for definition.
                ctx.strokeStyle = 'rgb(20, 20, 25)';
                ctx.lineWidth = 2;
                ctx.stroke();
            }
            if (part !== 'posts' && t > 0.1) {
                ctx.save();
                ctx.globalCompositeOperation = 'lighter';
                ctx.globalAlpha = 0.6 * t;
                ctx.drawImage(
                    this.getGlowSprite(VIS_GLOW_R),
                    bulbCx - VIS_GLOW_R, bulbCy - VIS_GLOW_R,
                    VIS_GLOW_R * 2, VIS_GLOW_R * 2,
                );
                ctx.restore();
            }
        }
    }


    drawStreetLampShadowsAtLayer(
        ctx: CanvasRenderingContext2D,
        lamps: readonly import('../decor/streetLamps').StreetLamp[],
        layer: number,
        light: { angle: number; elevation: number },
        nightStrength: number,
    ): void {
        const dayFactor = Math.max(0, 1 - nightStrength);
        if (dayFactor < 0.05) return;
        const lightAngle = light.angle * Math.PI / 180;
        const lightElevation = Math.max(0.1, Math.min(1, light.elevation));
        const sx = Math.sin(lightAngle) / lightElevation;
        const sy = -Math.cos(lightAngle) / lightElevation;
        ctx.save();
        ctx.globalCompositeOperation = 'multiply';
        ctx.globalAlpha = 0.35 * dayFactor;
        ctx.lineCap = 'round';
        ctx.strokeStyle = 'rgb(20, 20, 20)';
        ctx.lineWidth = 2;
        for (const lamp of lamps) {
            if (lamp.roadLayer + 1 !== layer) continue;
            const armSign = lamp.y > 0 ? -1 : 1;
            const baseX = lamp.x;
            const baseY = lamp.y;
            // P100 — visible-sprite mast height for sun-shadow projection
            // (see ShadowRenderer.applyCarShadowToLitCanvas for rationale).
            const bulbZ = lamp.bulbHeight + (lamp.roadLayer + 1) * HEIGHT_PER_LAYER;
            const shadowX = baseX + armSign * 6 + sx * bulbZ;
            const shadowY = baseY - lamp.bulbHeight + sy * bulbZ;
            ctx.beginPath();
            ctx.moveTo(baseX, baseY);
            ctx.lineTo(shadowX, shadowY);
            ctx.stroke();
        }
        ctx.restore();
    }

}
