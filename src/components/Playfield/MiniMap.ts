import {drawPolylineShape} from "./PlayfieldUtils";
import Track from "./Track";
import Car from "../Car/Car";
import {Dimensions} from "../../utils/Utils";

export default class MiniMap {
    track: Track;
    maxWidth: number;
    scale: number;
    ctx: CanvasRenderingContext2D;
    position: { x: number, y: number };

    constructor(props: { offscreenCtx: CanvasRenderingContext2D, track: Track, maxWidth: number, position?: { x: number, y: number } }) {
        this.track = props.track;
        this.maxWidth = props.maxWidth;
        this.position = props.position || { x: 0, y: 0 };
        const minimapScale = this.maxWidth / props.track.mapSize.width; // adjust this value to change the size of the minimap
        this.scale = minimapScale;
        // console.log("minimapScale", minimapScale)
        this.ctx = props.offscreenCtx;
        // draw the minimap background
    }

    setTrack(track: Track, ctx: CanvasRenderingContext2D) {
        this.track = track;
        this.initBackground(ctx)
    }

    initBackground(ctx: CanvasRenderingContext2D): void {
        ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
        ctx.fillStyle = 'rgba(40,40,40,0.9)';
        // P075 — was bright white `rgb(220,220,220)` @ 2px which read as a
        // glaring frame. Subtle near-black @ 1px reads like a real-world
        // map outline against the dark fill.
        ctx.strokeStyle = 'rgba(0,0,0,0.6)';
        ctx.lineWidth = 1;

        // P011 / E10: chunked tracks suppress the legacy primary bounds.
        // Mirror that here — fill each chunked ribbon, stroke the open
        // outer/inner polylines so cap edges stay invisible.
        //
        // NOTE: this paints into the OFFSCREEN minimap canvas that's sized
        // exactly to the scaled mapSize. WorldRenderer composites it onto
        // the main canvas at `position` later. Do NOT add `position` here
        // (that's what the legacy `drawPolylineShape` does too — scale-only).
        if (this.track.isPrimarySuppressed()) {
            const ribbons = this.track.getExtraBoundariesForRender();
            const strokes = this.track.getExtraStrokesForRender();
            for (let i = 0; i < ribbons.length; i++) {
                const ringSet = ribbons[i];
                for (const ring of ringSet) {
                    if (ring.length < 3) continue;
                    ctx.beginPath();
                    ctx.moveTo(ring[0][0] * this.scale, ring[0][1] * this.scale);
                    for (let j = 1; j < ring.length; j++) {
                        ctx.lineTo(ring[j][0] * this.scale, ring[j][1] * this.scale);
                    }
                    ctx.closePath();
                    ctx.fill();
                }
                const lines = strokes[i];
                if (lines) {
                    for (const line of lines) {
                        if (line.length < 2) continue;
                        ctx.beginPath();
                        ctx.moveTo(line[0][0] * this.scale, line[0][1] * this.scale);
                        for (let j = 1; j < line.length; j++) {
                            ctx.lineTo(line[j][0] * this.scale, line[j][1] * this.scale);
                        }
                        ctx.stroke();
                    }
                }
            }
            // E41-followup — also fill ramp polygons so the minimap
            // shows a continuous track ribbon. After E40 chunks end
            // exactly at the ramp's near edge, so without this fill
            // there's a visible gap at every layer transition.
            const ramps = this.track.getRampPolygons();
            for (const ramp of ramps) {
                const p = ramp.polygon;
                if (p.length < 3) continue;
                ctx.beginPath();
                ctx.moveTo(p[0][0] * this.scale, p[0][1] * this.scale);
                for (let j = 1; j < p.length; j++) {
                    ctx.lineTo(p[j][0] * this.scale, p[j][1] * this.scale);
                }
                ctx.closePath();
                ctx.fill();
            }
            return;
        }

        drawPolylineShape(ctx, this.track.boundaries, this.scale);
    }

    draw(ctx: CanvasRenderingContext2D, cars: Car[]) {
        const minimapWidth = this.track.mapSize.width * this.scale;
        const minimapHeight = this.track.mapSize.height * this.scale;

        // Draw checkpoints on minimap (optional)
        this.drawCheckpointsMini(ctx);

        // draw the cars on the minimap
        for (let id in cars) {
            let curCar = cars[id];
            let x = curCar.position.x * this.scale + this.position.x;
            let y = curCar.position.y * this.scale + this.position.y;

            // draw the car as a small rectangle
            ctx.strokeStyle = 'rgb(0,0,0)'; // black border
            ctx.lineWidth = 1;


            // Save the current state of the canvas
            ctx.save();
            ctx.translate(x, y);

            // Translate to the center of the car
            ctx.translate(
                curCar.carType.dimensions.width * this.scale * 1.25,
                curCar.carType.dimensions.length * this.scale * 1.25);

            ctx.rotate(curCar.angle);

            // Convert the car's color value from p5 to the canvas API
            ctx.fillStyle = curCar.color.toCSS()

            // Draw the car, moving it back by half its width and height
            ctx.fillRect(
                -curCar.carType.dimensions.length * this.scale * 1.25,
                -curCar.carType.dimensions.length * this.scale * 1.25,
                curCar.carType.dimensions.length * this.scale * 5.5,
                curCar.carType.dimensions.length * this.scale * 5.5);

            // Restore the saved state of the canvas
            ctx.restore();
        }
    }

    drawCheckpointsMini(ctx: CanvasRenderingContext2D, _activated?: Set<number>): void {
        // P075 — only the start line draws on the minimap; the row of
        // checkpoint lines was visual clutter (and the bright green
        // read as "toxic" against the dark map). Start line itself
        // muted to light grey.
        if (!this.track.checkpoints) return;
        for (const checkpoint of this.track.checkpoints) {
            if (!checkpoint.isStart) continue;
            ctx.save();
            ctx.strokeStyle = 'rgba(220,220,220,0.7)';
            ctx.lineWidth = 2;
            const ax = checkpoint.a.x * this.scale + this.position.x;
            const ay = checkpoint.a.y * this.scale + this.position.y;
            const bx = checkpoint.b.x * this.scale + this.position.x;
            const by = checkpoint.b.y * this.scale + this.position.y;
            ctx.beginPath();
            ctx.moveTo(ax, ay);
            ctx.lineTo(bx, by);
            ctx.stroke();
            ctx.restore();
        }
    }
}
