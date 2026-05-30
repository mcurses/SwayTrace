import { describe, expect, test } from '@jest/globals';
import { CollectibleController } from "../CollectibleController";
import { CenterlineForSpawn } from "../spawn";

function straightCenterline(): CenterlineForSpawn {
    const samples = [];
    const widthSeries = [];
    for (let i = 0; i <= 20; i++) {
        samples.push({ x: i * 50, y: 0 });
        widthSeries.push(1); // unitless multiplier — matches production
    }
    return { samples, widthSeries, halfWidth: 40 };
}

// Deterministic rng for reproducible tests
function seqRng(values: number[]): () => number {
    let i = 0;
    return () => values[i++ % values.length];
}

describe("CollectibleController", () => {
    test("starts empty before centerline is set", () => {
        const c = new CollectibleController();
        expect(c.getActive().length).toBe(0);
    });

    test("setCenterline spawns maxAlive items", () => {
        const c = new CollectibleController({ rng: seqRng([0.1, 0.2, 0.3, 0.4]) });
        c.setCenterline(straightCenterline());
        expect(c.getActive().length).toBe(2);
    });

    test("custom maxAlive respected", () => {
        const c = new CollectibleController({ maxAlive: 4, rng: seqRng([0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8]) });
        c.setCenterline(straightCenterline());
        expect(c.getActive().length).toBe(4);
    });

    test("each item has unique id + valid position fields", () => {
        const c = new CollectibleController({ rng: seqRng([0.1, 0.2, 0.3, 0.4]) });
        c.setCenterline(straightCenterline());
        const items = c.getActive();
        expect(items[0].id).not.toBe(items[1].id);
        for (const item of items) {
            expect(typeof item.id).toBe('string');
            expect(typeof item.seed).toBe('number');
            expect(typeof item.x).toBe('number');
            expect(typeof item.y).toBe('number');
            expect(item.layer).toBe(0);
        }
    });

    test("pickup removes the item and spawns a replacement (invariant: always maxAlive)", () => {
        const c = new CollectibleController({ rng: seqRng([0.1, 0.2, 0.3, 0.4, 0.5, 0.6]) });
        c.setCenterline(straightCenterline());
        const before = c.getActive().slice();
        expect(before.length).toBe(2);
        const pickedId = before[0].id;
        expect(c.pickup(pickedId)).toBe(true);
        const after = c.getActive();
        expect(after.length).toBe(2);
        expect(after.find((x) => x.id === pickedId)).toBeUndefined();
    });

    test("pickup(id, false) removes WITHOUT spawning a replacement (online mode)", () => {
        const c = new CollectibleController({ rng: seqRng([0.1, 0.2, 0.3, 0.4, 0.5, 0.6]) });
        c.setCenterline(straightCenterline());
        const before = c.getActive().slice();
        expect(before.length).toBe(2);
        const pickedId = before[0].id;
        expect(c.pickup(pickedId, false)).toBe(true);
        // No replacement — server snapshot will provide it.
        expect(c.getActive().length).toBe(1);
        expect(c.getActive().find((x) => x.id === pickedId)).toBeUndefined();
    });

    test("pickup returns false when id not found (race already lost)", () => {
        const c = new CollectibleController({ rng: seqRng([0.1, 0.2, 0.3, 0.4]) });
        c.setCenterline(straightCenterline());
        expect(c.pickup("nonexistent")).toBe(false);
        expect(c.getActive().length).toBe(2);
    });

    test("null centerline empties the list (track unload)", () => {
        const c = new CollectibleController({ rng: seqRng([0.1, 0.2, 0.3, 0.4]) });
        c.setCenterline(straightCenterline());
        expect(c.getActive().length).toBe(2);
        c.setCenterline(null);
        expect(c.getActive().length).toBe(0);
    });

    test("empty-sample centerline stays empty", () => {
        const c = new CollectibleController();
        c.setCenterline({ samples: [], widthSeries: [], halfWidth: 40 });
        expect(c.getActive().length).toBe(0);
    });

    test("findPickupAt returns the collectible when car is inside radius", () => {
        const c = new CollectibleController({ rng: seqRng([0.1, 0.2, 0.3, 0.4]) });
        c.setCenterline(straightCenterline());
        const first = c.getActive()[0];
        // Standing exactly on the orb → hit.
        const hit = c.findPickupAt(first.x, first.y, 25);
        expect(hit?.id).toBe(first.id);
    });

    test("findPickupAt returns null when car is outside radius", () => {
        const c = new CollectibleController({ rng: seqRng([0.1, 0.2, 0.3, 0.4]) });
        c.setCenterline(straightCenterline());
        expect(c.findPickupAt(99999, 99999, 25)).toBeNull();
    });

    test("findPickupAt respects the radius boundary", () => {
        const c = new CollectibleController({ rng: seqRng([0.1, 0.2, 0.3, 0.4]) });
        c.setCenterline(straightCenterline());
        const first = c.getActive()[0];
        // 24 units away → inside radius 25.
        expect(c.findPickupAt(first.x + 24, first.y, 25)?.id).toBe(first.id);
        // 26 units away → outside radius 25.
        expect(c.findPickupAt(first.x + 26, first.y, 25)).toBeNull();
    });

    test("applyServerSnapshot adds new items + removes absent ones + preserves known XYs", () => {
        const c = new CollectibleController({ rng: seqRng([0.1, 0.2, 0.3, 0.4]) });
        c.setCenterline(straightCenterline());
        const localBefore = c.getActive().slice();
        expect(localBefore.length).toBe(2);

        // Server snapshot: includes one of our locals (preserves it) + a brand-new id.
        c.applyServerSnapshot([
            { id: localBefore[0].id, seed: localBefore[0].seed },
            { id: 'server-new-1', seed: 0xdead1234 },
        ]);
        const after = c.getActive();
        expect(after.length).toBe(2);
        // Preserved entry keeps its position (no re-spawn).
        const preserved = after.find((x) => x.id === localBefore[0].id);
        expect(preserved?.x).toBeCloseTo(localBefore[0].x, 5);
        expect(preserved?.y).toBeCloseTo(localBefore[0].y, 5);
        // New entry computed from server seed.
        const fresh = after.find((x) => x.id === 'server-new-1');
        expect(fresh).toBeDefined();
        // The other local item (not in snapshot) was removed.
        expect(after.find((x) => x.id === localBefore[1].id)).toBeUndefined();
    });

    test("applyServerSnapshot with no centerline drops unknown locals", () => {
        const c = new CollectibleController();
        c.setCenterline({ samples: [], widthSeries: [], halfWidth: 40 });
        c.applyServerSnapshot([{ id: 'srv-1', seed: 123 }]);
        // Centerline empty → can't position new items; list stays empty.
        expect(c.getActive().length).toBe(0);
    });

    test("ids never repeat across pickups", () => {
        const c = new CollectibleController({ rng: seqRng([0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9]) });
        c.setCenterline(straightCenterline());
        const seenIds = new Set<string>();
        for (const item of c.getActive()) seenIds.add(item.id);
        for (let i = 0; i < 5; i++) {
            const target = c.getActive()[0].id;
            c.pickup(target);
            for (const item of c.getActive()) seenIds.add(item.id);
        }
        // Each unique id, plus the original 2, totals ≥ 7 (some overlap if any) — strict: 2 initial + 5 replacements = 7
        expect(seenIds.size).toBe(7);
    });
});
