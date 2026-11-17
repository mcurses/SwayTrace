/**
 * When does a lost WebGL context mean "stop using GL for this session"?
 *
 * A phone takes the context away now and then (tab switch, memory
 * pressure) and gives it back; that is normal and must not cost the fast
 * path. A burst of losses means the device cannot hold the context, and
 * retrying only adds stutter. One rule for every GL user in the game.
 */
export const PERMANENT_LOSS_COUNT = 5;
export const PERMANENT_LOSS_WINDOW_MS = 10_000;

/**
 * Record a loss at `now` in `timestamps` (kept in place, pruned to the
 * window) and say whether GL should be given up for good.
 */
export function shouldLatchPermanentLoss(timestamps: number[], now: number): boolean {
    timestamps.push(now);
    const cutoff = now - PERMANENT_LOSS_WINDOW_MS;
    while (timestamps.length > 0 && timestamps[0] < cutoff) timestamps.shift();
    return timestamps.length >= PERMANENT_LOSS_COUNT;
}
