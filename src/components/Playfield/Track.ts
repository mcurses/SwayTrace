import {constrain, Dimensions} from "../../utils/Utils";
import Vector from "../../utils/Vector"
import {drawPolylineShape, drawCRSplinePath} from "./PlayfieldUtils";
import {createShader, createProgram, createTexture} from "../../utils/WebGLUtils";
import { Checkpoint, computeCheckpoints } from "../../race/CheckpointGenerator";


interface WallHit {
    distance: number;
    normalVector: Vector;
    wallStart: Vector;
    wallEnd: Vector;
}

interface LayerCollision {
    boundaries: number[][][];
    ringAreas: number[];
    outerIndex: number;
    inwardSign: number[];
}

class Track {
    name: string;
    boundaries: number[][][];
    mapSize: Dimensions
    program: WebGLProgram;
    resolutionLocation: WebGLUniformLocation;
    distanceFieldLocation: WebGLUniformLocation;
    color1Location: WebGLUniformLocation;
    color2Location: WebGLUniformLocation;
    texture: WebGLTexture;
    checkpoints: Checkpoint[] = [];

    // Ring metadata for collision normals (primary / layer 0)
    private ringAreas: number[] = [];
    private outerIndex: number = 0;
    private inwardSign: number[] = [];

    // E07.2: additional layers' collision data, keyed by layer index.
    // Layer 0 is the primary track (above). Other layers (bridges, tunnels)
    // are added via setExtraRegions().
    private extraLayers: Map<number, LayerCollision> = new Map();
    private extraBoundariesForRender: number[][][][] = [];
    
    // Smooth rendering cache
    private smoothPath: Path2D | null = null;
    private smoothTension: number = 0.5;
    private useSmoothRendering: boolean = true;

    constructor(name: string,trackCtx: CanvasRenderingContext2D, mapSize: Dimensions, boundaries: number[][][]) {
        this.mapSize = mapSize;
        this.boundaries = boundaries;
        // this.draw(trackCtx);

        // const vertexShaderSource = `
        //     attribute vec2 a_position;
        //     void main() {
        //         gl_Position = vec4(a_position, 0.0, 1.0);
        //     }
        // `;
        //
        // const fragmentShaderSource = `
        //     precision mediump float;
        //     void main() {
        //         gl_FragColor = vec4(1.0, 0.0, 0.0, 1.0); // red color
        //     }
        // `;
        // // Create the WebGL context and program
        // const gl = trackCanvas.getContext('webgl');
        // console.log("gl", gl)
        // if (!gl) {
        //     throw new Error("Unabl:)e to create WebGL context. Your browser or machine may not support it.");
        // }
        // const vertexShader = createShader(gl, gl.VERTEX_SHADER, vertexShaderSource);
        // const fragmentShader = createShader(gl, gl.FRAGMENT_SHADER, fragmentShaderSource);
        // this.program = createProgram(gl, vertexShader, fragmentShader);
        //
        // // Get the uniform locations
        // this.resolutionLocation = gl.getUniformLocation(this.program, "u_resolution");
        // this.distanceFieldLocation = gl.getUniformLocation(this.program, "u_distanceField");
        // this.color1Location = gl.getUniformLocation(this.program, "u_color1");
        // this.color2Location = gl.getUniformLocation(this.program, "u_color2");
        //
        // // Create the texture for the distance field
        // const distanceField = this.createDistanceField();
        // const {width, height} = this.mapSize;
        // this.texture = createTexture(gl, distanceField, width, height);
    }

    setBounds(boundaries: number[][][], ctx: CanvasRenderingContext2D) {
        this.boundaries = boundaries;
        
        // Compute ring metadata for collision normals
        this.ringAreas = boundaries.map(ring => this.computeSignedArea(ring));
        this.outerIndex = this.ringAreas.reduce((maxIdx, area, idx, areas) => 
            Math.abs(area) > Math.abs(areas[maxIdx]) ? idx : maxIdx, 0);
        this.inwardSign = this.ringAreas.map(area => area >= 0 ? 1 : -1); // CCW => +1
        
        // Rebuild cached smooth path for rendering
        this.rebuildSmoothPath();
        
        this.computeCheckpoints();
        this.draw(ctx);
    }

    computeCheckpoints(stride: number = 10): void {
        this.checkpoints = computeCheckpoints(this.boundaries, { stride });
    }

    drawCheckpoints(ctx: CanvasRenderingContext2D, opts?: { showIds?: boolean; activated?: Set<number> }): void {
        for (const checkpoint of this.checkpoints) {
            ctx.save();
            
            if (checkpoint.isStart) {
                ctx.strokeStyle = 'rgba(0, 255, 0, 0.85)'; // Bright green for start/finish
                ctx.lineWidth = 3;
            } else if (opts?.activated?.has(checkpoint.id)) {
                ctx.strokeStyle = 'rgba(0, 255, 0, 0.5)'; // Pale green for activated
                ctx.lineWidth = 1;
            } else {
                ctx.strokeStyle = 'rgba(255, 255, 255, 0.6)'; // White for inactive
                ctx.lineWidth = 1;
            }
            
            ctx.beginPath();
            ctx.moveTo(checkpoint.a.x, checkpoint.a.y);
            ctx.lineTo(checkpoint.b.x, checkpoint.b.y);
            ctx.stroke();
            
            if (opts?.showIds) {
                ctx.fillStyle = 'rgba(255, 255, 255, 0.8)';
                ctx.font = '12px Arial';
                const midX = (checkpoint.a.x + checkpoint.b.x) / 2;
                const midY = (checkpoint.a.y + checkpoint.b.y) / 2;
                ctx.fillText(checkpoint.id.toString(), midX, midY);
            }
            
            ctx.restore();
        }
    }

    /**
     * E07.2: install extra collision regions on layers above 0. Already-scaled
     * to world coordinates. Existing layer-0 boundaries remain on `this.boundaries`.
     */
    setExtraRegions(regions: { layer: number; boundaries: number[][][] }[]): void {
        this.extraLayers.clear();
        this.extraBoundariesForRender = [];
        for (const region of regions) {
            if (region.layer === 0) continue; // layer 0 is the primary track
            const ringAreas = region.boundaries.map(ring => this.computeSignedArea(ring));
            const outerIndex = ringAreas.reduce((maxIdx, area, idx, areas) =>
                Math.abs(area) > Math.abs(areas[maxIdx]) ? idx : maxIdx, 0);
            const inwardSign = ringAreas.map(area => area >= 0 ? 1 : -1);
            this.extraLayers.set(region.layer, {
                boundaries: region.boundaries,
                ringAreas,
                outerIndex,
                inwardSign,
            });
            this.extraBoundariesForRender.push(region.boundaries);
        }
    }

    getWallHit(car): WallHit {
        const carLayer = (car?.layer ?? 0) | 0;
        const collision: LayerCollision = carLayer === 0
            ? { boundaries: this.boundaries, ringAreas: this.ringAreas, outerIndex: this.outerIndex, inwardSign: this.inwardSign }
            : (this.extraLayers.get(carLayer) ?? { boundaries: [], ringAreas: [], outerIndex: 0, inwardSign: [] });

        for (let side = 0; side < collision.boundaries.length; side++) {
            const sideBoundaries = collision.boundaries[side];
            for (let i = 0; i < sideBoundaries.length - 1; i++) {
                const start = new Vector(sideBoundaries[i][0], sideBoundaries[i][1]);
                const end = new Vector(sideBoundaries[i + 1][0], sideBoundaries[i + 1][1]);
                const carPos = car.position;

                const lineDist = Vector.dist(carPos, this.closestPointOnLine(start, end, carPos));

                if (lineDist < car.carType.dimensions.length / 2) {
                    const boundaryVector = Vector.sub(end, start);
                    let normalVector = new Vector(-boundaryVector.y, boundaryVector.x);
                    normalVector = normalVector.mult(collision.inwardSign[side] || 1);
                    if (side !== collision.outerIndex) {
                        normalVector = normalVector.mult(-1);
                    }
                    normalVector = normalVector.normalize();

                    return {
                        distance: lineDist,
                        normalVector,
                        wallStart: start,
                        wallEnd: end,
                    };
                }
            }
        }

        return null;
    }

    draw(ctx: CanvasRenderingContext2D) {
        ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);

        // Set the style for the track
        ctx.fillStyle = 'rgb(60,60,60)';
        ctx.strokeStyle = 'rgb(0,0,0)';
        ctx.lineWidth = 20;
        ctx.lineJoin = 'round';
        ctx.lineCap = 'round';

        if (this.useSmoothRendering && this.smoothPath) {
            // Even-odd rule keeps inner rings as holes
            ctx.fill(this.smoothPath, 'evenodd');
            ctx.stroke(this.smoothPath);
        } else {
            // Fallback: original polyline rendering
            drawPolylineShape(ctx, this.boundaries, 1);
        }

        // E07.2: paint extra layers on top of layer 0 (no per-layer styling yet —
        // they're visually identical; story 7.4 adds region-specific styling).
        for (const regionBoundaries of this.extraBoundariesForRender) {
            const path = drawCRSplinePath(regionBoundaries, 1, this.smoothTension);
            ctx.fill(path, 'evenodd');
            ctx.stroke(path);
        }


        // const gl = ctx.canvas.getContext('webgl');
        // gl.useProgram(this.program);
        // gl.uniform2f(this.resolutionLocation, ctx.canvas.width, ctx.canvas.height);
        // gl.uniform1i(this.distanceFieldLocation, 0);  // Texture unit 0
        // gl.uniform4f(this.color1Location, 1, 0, 0, 1);  // Replace with your actual colors
        // gl.uniform4f(this.color2Location, 0, 0, 1, 1);  // Replace with your actual colors
        //
        // // Bind the texture and draw the track
        // gl.activeTexture(gl.TEXTURE0);
        // gl.bindTexture(gl.TEXTURE_2D, this.texture);
        // gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }

    createDistanceField(): Float32Array {
        const {width, height} = this.mapSize;

        let distanceField = new Float32Array(width * height);

        // Loop over each pixel in the track
        for (let y = 0; y < height; y++) {
            for (let x = 0; x < width; x++) {
                let minDist = Infinity;
                let point = new Vector(x, y);

                // Iterate over each boundary line
                for (let side = 0; side < this.boundaries.length; side++) {
                    let sideBoundaries = this.boundaries[side]
                    for (let i = 0; i < sideBoundaries.length - 1; i++) {
                        let start = new Vector(sideBoundaries[i][0], sideBoundaries[i][1]);
                        let end = new Vector(sideBoundaries[i + 1][0], sideBoundaries[i + 1][1]);

                        let closestPoint = this.closestPointOnLine(start, end, point);
                        let dist = Vector.dist(point, closestPoint);

                        if (dist < minDist) {
                            minDist = dist;
                        }
                    }
                }

                // Write the minimum distance to the distance field
                distanceField[y * width + x] = minDist;
            }
        }

        return distanceField;
    }


    closestPointOnLine(start: Vector, end: Vector, point: Vector): Vector {
        let startToEnd = Vector.sub(end, start);
        let startToPoint = Vector.sub(point, start);

        let magnitude = startToEnd.mag();
        let startToEndNormalized = startToEnd.normalize();

        let dot = startToPoint.dot(startToEndNormalized);

        dot = constrain(dot, 0, magnitude);

        return Vector.add(start, startToEndNormalized.mult(dot));
    }

    private rebuildSmoothPath(): void {
        // Build a single cached path for all rings at scale 1 (world units)
        if (!this.boundaries || this.boundaries.length === 0) {
            this.smoothPath = null;
            return;
        }
        this.smoothPath = drawCRSplinePath(this.boundaries, 1, this.smoothTension);
    }

    // Optional public setters for runtime tuning:
    setSmoothTension(t: number): void {
        // clamp to a sensible range
        const clamped = Math.max(0, Math.min(1, t));
        if (clamped === this.smoothTension) return;
        this.smoothTension = clamped;
        this.rebuildSmoothPath();
    }

    setUseSmoothRendering(use: boolean): void {
        this.useSmoothRendering = !!use;
    }

    private computeSignedArea(points: number[][]): number {
        if (points.length < 3) return 0;

        let area = 0;
        const n = points.length;

        for (let i = 0; i < n; i++) {
            const j = (i + 1) % n;
            area += points[i][0] * points[j][1];
            area -= points[j][0] * points[i][1];
        }

        return area / 2;
    }
}

export default Track;
