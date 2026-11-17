/**
 * Follows the track of the multiplayer room the player is in.
 *
 * When the room's track is one this browser does not have, it is fetched
 * from the server first. If that fails the player stays on their old
 * track, and players on different tracks never see each other. That used
 * to happen silently (one console warning, no retry). Now the player is
 * told, the fetch is retried a few times, and they are told again when it
 * finally worked or when it gave up.
 */

export const ROOM_TRACK_RETRY_MS = 4000;
export const ROOM_TRACK_MAX_ATTEMPTS = 4;

export interface RoomTrackFollowerDeps {
    /** Make the track loadable in this browser (download if needed). */
    ensureAvailable(trackId: string): Promise<boolean>;
    /** The track the local player is on right now. */
    currentTrack(): string;
    /** The track the current room is on, or null when not in a room. */
    roomTrack(): string | null;
    load(trackId: string): void;
    notify(text: string): void;
    wait(ms: number): Promise<void>;
}

export type FollowResult = 'already-there' | 'loaded' | 'superseded' | 'failed';

export class RoomTrackFollower {
    private generation = 0;

    constructor(private readonly deps: RoomTrackFollowerDeps) {}

    /** Stop any retry in progress (the player left the room). */
    cancel(): void {
        this.generation++;
    }

    async follow(trackId: string): Promise<FollowResult> {
        const generation = ++this.generation;
        for (let attempt = 0; attempt < ROOM_TRACK_MAX_ATTEMPTS; attempt++) {
            if (!trackId || trackId === this.deps.currentTrack()) return 'already-there';
            // On a retry the room may have moved on to another track.
            if (attempt > 0 && this.deps.roomTrack() !== trackId) return 'superseded';

            const available = await this.deps.ensureAvailable(trackId);
            if (generation !== this.generation) return 'superseded';
            if (available) {
                this.deps.load(trackId);
                if (attempt > 0) this.deps.notify("Loaded the room's track.");
                return 'loaded';
            }

            if (attempt === 0) {
                this.deps.notify("Couldn't load this room's track. You won't see the other players until it loads. Retrying…");
            }
            if (attempt < ROOM_TRACK_MAX_ATTEMPTS - 1) {
                await this.deps.wait(ROOM_TRACK_RETRY_MS);
                if (generation !== this.generation) return 'superseded';
            }
        }
        this.deps.notify("Still can't load this room's track. Check your connection, or ask the host to pick another track.");
        return 'failed';
    }
}
