import {Dimensions} from "../../utils/Utils";
import {HSLColor} from "../../utils/HSLColor";

interface TurnRate {
    drifting: number;
    gripping: number;
}

interface Grip {
    drifting: number;
    gripping: number;
}
export interface CarType {
    name: string;
    turnRate: TurnRate;
    grip: Grip;
    driftThreshold: number;
    mass: number;
    dimensions: Dimensions
    engineForce: number;
    baseColor: HSLColor;
    /** Optional sprite URL; when present, Car.render draws the image instead of the colored rect. */
    sprite?: string;
}
