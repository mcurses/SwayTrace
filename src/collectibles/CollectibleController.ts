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
     * Remove a collectible by id. By default also spawns a replacement
     * so the alive count returns to maxAlive (used for single-player /
     * offline). Pass `spawnReplacement = false` in online mode so the
     * server's snapshot is the source of truth for the replacement
     * (avoids a brief "wrong-XY local replacement → server XY" jump).
     *
     * Returns true if the id was found and removed (= caller's pickup
     * was authoritative), false if it was already gone (e.g. race
     * already adjudicated).
     */
    pickup(id: string, spawnReplacement: boolean = true): boolean {
        const idx = this.items.findIndex((c) => c.id === id);
        if (idx < 0) return false;
        this.items.splice(idx, 1);
        if (spawnReplacement && this.centerline) this.spawnOne();
        return true;
    }

    /**
     * E21.5 — replace the local list with the server's authoritative
     * snapshot. Preserves XY of items whose id is already known (so
     * the orb doesn't jitter if the server resends the same entry);
     * computes XY from seed for newly-seen items using the current
     * centerline. Items absent from the snapshot are removed.
     * Caller must have called setCenterline first (otherwise newly-
     * seen items can't be positioned and are skipped).
     */
    applyServerSnapshot(items: readonly { id: string; seed: number }[]): void {
        if (!this.centerline || this.centerline.samples.length === 0) {
            // Without centerline we can't position newly-seen items.
            // Still drop unknown locals so we don't show stale orbs.
            this.items = this.items.filter((c) => items.some((s) => s.id === c.id));
            return;
        }
        const next: Collectible[] = [];
        for (const srv of items) {
            const existing = this.items.find((c) => c.id === srv.id);
            if (existing) {
                next.push(existing);
                continue;
            }
            // New entry — compute XY from the server's seed locally.
            const pos = spawnCollectible(srv.seed, this.centerline);
            next.push({ id: srv.id, seed: srv.seed, x: pos.x, y: pos.y, layer: pos.layer });
        }
        this.items = next;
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
