import { LayerTransition } from "../editor/EditorState";

/**
 * Runtime evaluator for E07.3 layer transitions. Each frame, call
 * `apply(car)` AFTER physics; if the car's centre is inside a transition
 * polygon AND the car wasn't already inside it last frame, swap
 * `car.layer` to the transition's `toLayer` (when the car's previous
 * layer matches `fromLayer`). Tracks last-triggered id to prevent
 * retriggering while still inside.
 */
export class LayerTransitionController {
    private transitions: LayerTransition[] = [];
    private lastInsideId: string | null = null;

    setTransitions(transitions: LayerTransition[]): void {
        this.transitions = transitions;
        this.lastInsideId = null;
    }

    /**
     * @returns the transition that fired this frame (or null). Story 7.4 will
     * read this to apply the ramp's launchZVelocity to car.vz.
     *
     * Transitions are BIDIRECTIONAL — the same polygon swaps the car between
     * its two adjacent layers regardless of approach direction. The
     * launch impulse (when present) only applies in the authored direction.
     */
    apply(car: { position: { x: number; y: number }; layer: number }): LayerTransition | null {
        let currentlyInside: LayerTransition | null = null;
        for (const t of this.transitions) {
            if (pointInPolygon(car.position.x, car.position.y, t.polygon)) {
                currentlyInside = t;
                break;
            }
        }

        if (!currentlyInside) {
            this.lastInsideId = null;
            return null;
        }

        if (currentlyInside.id === this.lastInsideId) {
            // Still inside the same zone — don't retrigger
            return null;
        }

        this.lastInsideId = currentlyInside.id;

        // Fire in either direction so the car can backtrack across a seam.
        if (car.layer === currentlyInside.fromLayer) {
            car.layer = currentlyInside.toLayer;
            return currentlyInside;
        }
        if (car.layer === currentlyInside.toLayer) {
            car.layer = currentlyInside.fromLayer;
            return currentlyInside;
        }
        return null;
    }
}

/**
 * Ray-cast point-in-polygon test. Polygon is given as an array of [x,y]
 * vertices, implicitly closed (last → first edge).
 */
export function pointInPolygon(x: number, y: number, polygon: number[][]): boolean {
    let inside = false;
    for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
        const xi = polygon[i][0], yi = polygon[i][1];
        const xj = polygon[j][0], yj = polygon[j][1];
        const intersects = ((yi > y) !== (yj > y)) &&
            (x < ((xj - xi) * (y - yi)) / (yj - yi + Number.EPSILON) + xi);
        if (intersects) inside = !inside;
    }
    return inside;
}
