/**
 * E60.1 — keeps a repeating error from flooding the log (and the
 * disk): at most `maxPerWindow` lines per kind per window. The first
 * line of the next window reports how many were swallowed.
 */

interface Slot {
    windowStartMs: number;
    count: number;
    suppressed: number;
}

export class LogLimiter {
    private slots = new Map<string, Slot>();

    constructor(
        private readonly maxPerWindow: number = 5,
        private readonly windowMs: number = 60_000,
    ) {}

    /** null = stay silent; otherwise the number of lines swallowed since the last one printed. */
    take(kind: string, nowMs: number): { suppressed: number } | null {
        let slot = this.slots.get(kind);
        if (!slot) {
            slot = { windowStartMs: nowMs, count: 0, suppressed: 0 };
            this.slots.set(kind, slot);
        }
        if (nowMs - slot.windowStartMs >= this.windowMs) {
            slot.windowStartMs = nowMs;
            slot.count = 0;
        }
        if (slot.count >= this.maxPerWindow) {
            slot.suppressed++;
            return null;
        }
        slot.count++;
        const suppressed = slot.suppressed;
        slot.suppressed = 0;
        return { suppressed };
    }
}
