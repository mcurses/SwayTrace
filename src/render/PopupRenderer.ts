/**
 * Lap-time delta popups — small floating numbers that pop up over
 * the car when you cross a checkpoint, scale-punch, then fade. Lives
 * here so WorldRenderer can stay focused on the world composite.
 * Extracted in E35.2.
 */
import Player from '../components/Player/Player';
import { DISPLAY_FONT } from '../ui/fonts';

/** Built once: the popups draw every frame, the string must not be. */
const POPUP_FONT = `bold 28px ${DISPLAY_FONT}`;

export interface TimeDeltaPopup {
    playerId: string;
    offsetY: number;
    text: string;
    color: string;
    ageMs: number;
    durationMs: number;
    rise: number;
    scalePunch: number;
}

function easeOutQuad(t: number): number {
    return 1 - (1 - t) * (1 - t);
}

export class PopupRenderer {
    private popups: TimeDeltaPopup[] = [];

    add({ playerId, offsetY, text, color }: { playerId: string; offsetY: number; text: string; color: string }): void {
        this.popups.push({
            playerId,
            offsetY,
            text,
            color,
            ageMs: 0,
            durationMs: 1200,
            rise: 50,
            scalePunch: 1.25,
        });
    }

    /** Advance the popup ages; drop any that finished. Call once per frame. */
    update(deltaMs: number): void {
        for (let i = this.popups.length - 1; i >= 0; i--) {
            this.popups[i].ageMs += deltaMs;
            if (this.popups[i].ageMs >= this.popups[i].durationMs) {
                this.popups.splice(i, 1);
            }
        }
    }

    /** Render all live popups at their owning player's position. */
    draw(ctx: CanvasRenderingContext2D, players: { [key: string]: Player }): void {
        for (const popup of this.popups) {
            const player = players[popup.playerId];
            if (!player) continue;

            const progress = popup.ageMs / popup.durationMs;
            const opacity = 1 - progress;
            const yOffset = easeOutQuad(progress) * popup.rise;

            const scaleProgress = Math.min(popup.ageMs / 150, 1);
            const scale = popup.scalePunch - (popup.scalePunch - 1.0) * scaleProgress;

            const x = player.car.position.x;
            const y = player.car.position.y + popup.offsetY - yOffset;

            ctx.save();
            ctx.translate(x, y);
            ctx.scale(scale, scale);
            ctx.globalAlpha = opacity;

            ctx.font = POPUP_FONT;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';

            ctx.strokeStyle = 'rgba(0, 0, 0, 0.8)';
            ctx.lineWidth = 3;
            ctx.strokeText(popup.text, 0, 0);

            ctx.fillStyle = popup.color;
            ctx.fillText(popup.text, 0, 0);

            ctx.restore();
        }
    }
}
