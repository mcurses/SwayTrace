/**
 * Drops stale or duplicated frames per sender, using the sequence number
 * the server stamps on every frame.
 *
 * The server's counter is per CONNECTION and restarts at 1 when a player
 * reconnects, while the sender id stays the same. A gate that only ever
 * accepts a higher number therefore rejected everything a reconnected
 * player sent until their new counter overtook the old one: they stayed
 * invisible to everyone else for as long as they had been connected
 * before. So a lower number is treated as a restarted counter, not as a
 * stale frame, when either holds:
 *  - nothing was accepted from this sender for RESTART_QUIET_MS (a real
 *    reconnect takes longer than that; reordered frames arrive within
 *    milliseconds of their neighbours), or
 *  - the number fell back by more than RESTART_GAP (far beyond any
 *    reordering).
 */
export const RESTART_QUIET_MS = 1000;
export const RESTART_GAP = 300;

export class SequenceGate {
  private readonly lastSeqById = new Map<string, number>();
  private readonly lastAcceptAtById = new Map<string, number>();

  constructor(private readonly now: () => number = () => Date.now()) {}

  shouldAccept(id: string, seq?: number | null): boolean {
    if (seq == null || seq <= 0) {
      return true;
    }

    const nowMs = this.now();
    const lastSeq = this.lastSeqById.get(id);
    if (lastSeq !== undefined && seq <= lastSeq) {
      const quietMs = nowMs - (this.lastAcceptAtById.get(id) ?? nowMs);
      const restarted = quietMs >= RESTART_QUIET_MS || lastSeq - seq > RESTART_GAP;
      if (!restarted) {
        return false;
      }
    }

    this.lastSeqById.set(id, seq);
    this.lastAcceptAtById.set(id, nowMs);
    return true;
  }

  reset(id?: string): void {
    if (id) {
      this.lastSeqById.delete(id);
      this.lastAcceptAtById.delete(id);
    } else {
      this.lastSeqById.clear();
      this.lastAcceptAtById.clear();
    }
  }
}

export default SequenceGate;
