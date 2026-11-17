/**
 * E60.4 — who has been gone for too long.
 *
 * A room member counts as present while their session has a live socket.
 * The tracker remembers when each member was first seen without one and
 * reports them once that has lasted the grace period. It is fed by a
 * periodic sweep over the members of all rooms, so it also covers
 * members who joined without ever opening a socket and rooms restored
 * from disk after a restart.
 */
export class PresenceTracker {
    private offlineSince = new Map<string, number>();

    constructor(private readonly graceMs: number) {}

    /**
     * @param members every session that is a member of some room
     * @returns the sessions whose absence has now lasted the grace period
     */
    sweep(now: number, members: Iterable<string>, isOnline: (session: string) => boolean): string[] {
        const gone: string[] = [];
        const seen = new Set<string>();
        for (const session of members) {
            if (seen.has(session)) continue;
            seen.add(session);
            if (isOnline(session)) {
                this.offlineSince.delete(session);
                continue;
            }
            const since = this.offlineSince.get(session);
            if (since === undefined) {
                this.offlineSince.set(session, now);
            } else if (now - since >= this.graceMs) {
                gone.push(session);
                this.offlineSince.delete(session);
            }
        }
        // Sessions that are in no room any more need no stamp.
        for (const session of this.offlineSince.keys()) {
            if (!seen.has(session)) this.offlineSince.delete(session);
        }
        return gone;
    }
}
