import {Dimensions, lerp, constrain} from "../../utils/Utils";
import Vector from "../../utils/Vector";

export default class Camera {
    private readonly canvasSize: Dimensions;
    // private readonly mapSize: Dimensions;
    private scale: number = 1;
    position: Vector;
    target: Vector;

    constructor(props) {
        this.canvasSize = props.canvasSize;
        // this.mapSize = props.mapSize;
        this.position = new Vector(0, 0);
        this.target = new Vector(0, 0);
    }

    setScale(scale: number): void {
        this.scale = scale;
    }

    /**
     * P060 — `dtMs` is the time since the previous render frame. Used to
     * derive a frame-rate-independent lerp coefficient via
     *   k = 1 - exp(-dt / τ)
     * which gives the same wall-clock convergence regardless of fps.
     * τ = ~75ms approximates the old hard-coded 0.2-per-frame feel at
     * 60fps. The old implementation passed `0.2` per frame literally —
     * at fluctuating dt that produced visible "slingshot" lag oscillation
     * (camera lag varied with frame time, car appeared to wobble by
     * up to ~half a car length when dtRender spiked from 8ms to 25ms).
     * `dtMs` defaults to ~16.67 so legacy callers that don't pass dt
     * land on the original 60fps-equivalent feel.
     */
    moveTowards(playerPos: Vector, dtMs: number = 1000 / 60) {
        // Calculate the desired camera position accounting for zoom
        this.target.x = -playerPos.x + (this.canvasSize.width / (2 * this.scale))
        this.target.y = -playerPos.y + (this.canvasSize.height / (2 * this.scale))
        const tau = 75;
        const dt = Math.min(dtMs, 250);  // cap monster pauses (tab background)
        const k = 1 - Math.exp(-dt / tau);
        this.position.x = lerp(this.position.x, this.target.x, k)
        this.position.y = lerp(this.position.y, this.target.y, k)
    }


}
