/**
 * E21.2 — Client-local collectible list manager. Owns a small fixed
 * set of alive collectibles (default 2) and maintains the "always N
 * alive" invariant. Seeds are generated locally for v1 (single-player
 * MVP); E21.5 swaps the seed source for server broadcasts.
 *
 * Pure data + invariant logic. Rendering is in WorldRenderer; pickup
 * detection + burst spawning + speed boost arrive in 21.3 / 21.4.
 */

import { Collectible, CenterlineForSpawn, spawnCollectible } from "./spawn";

export interface CollectibleControllerOptions {
    maxAlive?: number;
    /** PRNG seed source. Defaults to Math.random. Tests inject a deterministic one. */
    rng?: () => number;
}

export class CollectibleController {
    private items: Collectible[] = [];
    private centerline: CenterlineForSpawn | null = null;
    private nextId = 1;
    private readonly maxAlive: number;
    private readonly rng: () => number;

    constructor(opts: CollectibleControllerOptions = {}) {
        this.maxAlive = opts.maxAlive ?? 2;
        this.rng = opts.rng ?? Math.random;
    }

    /**
     * Install the active track's centerline and seed the alive list.
     * Called on track load; clears any prior list (different tracks
     * have different spawn positions).
     */
    setCenterline(centerline: CenterlineForSpawn | null): void {
        this.centerline = centerline;
        this.items = [];
        if (!centerline || centerline.samples.length === 0) return;
        while (this.items.length < this.maxAlive) {
            this.spawnOne();
        }
    }

    getActive(): readonly Collectible[] {
        return this.items;
    }

    /**
     * Remove a collectible by id and spawn a replacement so the alive
     * count returns to maxAlive. Returns true if the id was found and
     * removed (= caller's pickup was authoritative), false if it was
     * already gone (e.g. multiplayer race already adjudicated).
     */
    pickup(id: string): boolean {
        const idx = this.items.findIndex((c) => c.id === id);
        if (idx < 0) return false;
        this.items.splice(idx, 1);
        if (this.centerline) this.spawnOne();
        return true;
    }

    /**
     * E21.3 — find the first alive collectible within `pickupRadius`
     * of (x, y). Returns the matching collectible or null. Pure
     * read (does not remove). Caller decides whether to `pickup(id)`.
     */
    findPickupAt(x: number, y: number, pickupRadius: number): Collectible | null {
        const rSq = pickupRadius * pickupRadius;
        for (const c of this.items) {
            const dx = x - c.x;
            const dy = y - c.y;
            if (dx * dx + dy * dy <= rSq) return c;
        }
        return null;
    }

    private spawnOne(): void {
        if (!this.centerline) return;
        const seed = (this.rng() * 0xffffffff) >>> 0;
        const id = `c${this.nextId++}`;
        const pos = spawnCollectible(seed, this.centerline);
        this.items.push({ id, seed, x: pos.x, y: pos.y, layer: pos.layer });
    }
}
