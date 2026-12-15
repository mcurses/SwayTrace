import { afterEach, describe, expect, it } from "@jest/globals";
import Session from "../Session";
import CarData from "../../Car/CarData";
import { CarType } from "../../Car/CarType";
import { FIRST_VISIT_CAR, FIRST_VISIT_TRACK } from "../firstVisitDefaults";

const carNamed = (name: string): CarType => ({ name } as CarType);

describe("P147 — first-visit defaults", () => {
    const saved = CarData.types;
    afterEach(() => { CarData.types = saved; });

    it("a new session starts on the shared wh00p track with the hoonivan", () => {
        CarData.types = [carNamed("sedan"), carNamed(FIRST_VISIT_CAR)];
        const session = new Session("Player");
        expect(session.trackName).toBe(FIRST_VISIT_TRACK);
        expect(session.trackName).toBe("shared_z9px1i0wsm");
        expect(session.carType).toBe("hoonivan");
    });

    it("falls back to the first car when the hoonivan is missing from cars.json", () => {
        CarData.types = [carNamed("sedan"), carNamed("truck")];
        expect(new Session("Player").carType).toBe("sedan");
    });

    it("the hoonivan is in the shipped cars.json", () => {
        const cars = require("../../../assets/cars.json") as { types: { name: string }[] };
        expect(cars.types.map(t => t.name)).toContain(FIRST_VISIT_CAR);
    });
});
