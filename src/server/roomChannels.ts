/**
 * E60.5 — what a room shares besides car positions: its pickups and the
 * events waiting for the next frame that goes out to it. One channel per
 * room; a private session is its own channel (keyed by the session id).
 * Before this, all of it was one list for the whole server.
 */
export interface Collectible { id: string; seed: number }
export interface Burst { x: number; y: number; vx: number; vy: number }
export interface QueuedLapFinish {
    playerId: string; playerName: string; trackId: string;
    lapMs: number; lapNumber: number; finishServerMs: number;
}

export interface RoomChannel {
    collectibles: Collectible[];
    bursts: Burst[];
    lapFinishes: QueuedLapFinish[];
}

export const COLLECTIBLE_MAX_ALIVE = 2;

function newCollectible(): Collectible {
    return {
        id: Math.random().toString(36).slice(2, 10),
        seed: (Math.random() * 0xffffffff) >>> 0,
    };
}

export class RoomChannels {
    private channels = new Map<string, RoomChannel>();

    get(key: string): RoomChannel {
        let c = this.channels.get(key);
        if (!c) {
            c = { collectibles: [], bursts: [], lapFinishes: [] };
            for (let i = 0; i < COLLECTIBLE_MAX_ALIVE; i++) c.collectibles.push(newCollectible());
            this.channels.set(key, c);
        }
        return c;
    }

    /** First picker wins; the pickup is replaced. False when the id is not (or no longer) there. */
    pickup(key: string, collectibleId: string, burst: Burst): boolean {
        const c = this.get(key);
        const idx = c.collectibles.findIndex((x) => x.id === collectibleId);
        if (idx < 0) return false;
        c.collectibles.splice(idx, 1);
        c.collectibles.push(newCollectible());
        c.bursts.push(burst);
        return true;
    }

    /** Hands out the queued events once. */
    drain(key: string): { bursts: Burst[]; lapFinishes: QueuedLapFinish[] } {
        const c = this.get(key);
        const out = { bursts: c.bursts, lapFinishes: c.lapFinishes };
        c.bursts = [];
        c.lapFinishes = [];
        return out;
    }

    drop(key: string): void {
        this.channels.delete(key);
    }

    /** Forget channels whose room or session is gone. */
    prune(isLive: (key: string) => boolean): void {
        for (const key of this.channels.keys()) {
            if (!isLive(key)) this.channels.delete(key);
        }
    }

    get size(): number {
        return this.channels.size;
    }
}
