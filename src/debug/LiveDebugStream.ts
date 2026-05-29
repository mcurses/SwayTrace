/**
 * Live debug stream (E14 follow-up).
 *
 * When enabled (via `?debug=1` URL param or `window.__SWAYTRACE_DEBUG__ = true`),
 * batches structured events from the runtime and POSTs them to the game
 * server's `/debug-log` endpoint. The server appends them as JSONL so I
 * can `tail -F` while the user plays, and read the file when they
 * report a visual issue.
 *
 * Design constraints:
 *   - Never block the render loop. Events go into an in-memory queue;
 *     a setTimeout drains the queue every FLUSH_INTERVAL_MS or when it
 *     hits MAX_BATCH events.
 *   - Stay silent when disabled. enabled() returns false → emit() is a
 *     no-op (zero overhead beyond a flag check).
 *   - Don't crash the game if the server is down. fetch failures are
 *     swallowed; the queue is dropped on overflow.
 */

const FLUSH_INTERVAL_MS = 250;
const MAX_BATCH = 200;
const MAX_QUEUE = 4000;

function resolveBaseUrl(): string {
    if (typeof location === "undefined") return "http://localhost:3000";
    switch (location.hostname) {
        case "localhost": return "http://localhost:3000";
        case "cars.puhoy.net": return "https://cars.puhoy.net";
        default: return `${location.protocol}//${location.host}`;
    }
}

export interface DebugEvent {
    t: number;            // performance.now() at the emit site
    kind: string;         // 'session-start' | 'layerChange' | 'fadeChange' | 'frameSnapshot' | 'trailSummary' | ...
    [key: string]: any;   // payload — kept flat for jq friendliness
}

class LiveDebugStream {
    private _enabled = false;
    private queue: DebugEvent[] = [];
    private timer: number | null = null;
    private endpoint = `${resolveBaseUrl()}/debug-log`;
    private droppedCount = 0;

    enable(): void {
        if (this._enabled) return;
        this._enabled = true;
        this.scheduleFlush();
        this.emit({ t: performance.now(), kind: 'client-enable', userAgent: navigator?.userAgent ?? '' });
    }

    disable(): void {
        this._enabled = false;
        if (this.timer !== null) {
            clearTimeout(this.timer);
            this.timer = null;
        }
        this.queue.length = 0;
    }

    enabled(): boolean { return this._enabled; }

    /** Emit a structured event. No-op when disabled. */
    emit(ev: DebugEvent): void {
        if (!this._enabled) return;
        if (this.queue.length >= MAX_QUEUE) {
            this.droppedCount++;
            return;
        }
        this.queue.push(ev);
        if (this.queue.length >= MAX_BATCH) this.flush();
        // P057/P059 — large diagnostic dumps (`jitterMark`, `jitterStream`)
        // can blow past the server's POST body limit if several get
        // coalesced into one batch. Force-flush so each goes out alone.
        else if (ev.kind === 'jitterMark' || ev.kind === 'jitterStream') this.flush();
    }

    private scheduleFlush(): void {
        if (this.timer !== null) return;
        this.timer = window.setTimeout(() => {
            this.timer = null;
            this.flush();
            if (this._enabled) this.scheduleFlush();
        }, FLUSH_INTERVAL_MS);
    }

    private async flush(): Promise<void> {
        if (this.queue.length === 0) return;
        const batch = this.queue.splice(0, MAX_BATCH);
        if (this.droppedCount > 0) {
            batch.unshift({ t: performance.now(), kind: 'queue-overflow', dropped: this.droppedCount });
            this.droppedCount = 0;
        }
        try {
            await fetch(this.endpoint, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ events: batch }),
                keepalive: true,
            });
        } catch (_) {
            // Server down or unreachable. Drop silently — debug-only path.
        }
    }
}

export const liveDebug = new LiveDebugStream();

// Auto-enable from URL param or pre-set window flag.
if (typeof window !== 'undefined') {
    try {
        const params = new URLSearchParams(window.location.search);
        if (params.get('debug') === '1' || (window as any).__SWAYTRACE_DEBUG__ === true) {
            liveDebug.enable();
        }
    } catch (_) { /* SSR or malformed URL — ignore */ }
    (window as any).__SWAYTRACE_LIVE_DEBUG__ = liveDebug;
    // P065 — global helper to tag a run with a human-readable label so
    // the analyst can find it in the log later. Each call emits a
    // `debugLabel` event with `label`, the current performance.now(), and
    // tServer (set on the server side). The intended workflow:
    //   1. user reloads with ?debug=1
    //   2. user types `debugLabel('myExperiment')` in DevTools
    //   3. user plays
    //   4. user reloads (= ends the labeled run)
    // The analyst pairs label tServers with subsequent stream/perfFrame
    // events up to the next page-reload gap.
    (window as any).debugLabel = (label: string) => {
        const ev = { t: performance.now(), kind: 'debugLabel', label: String(label) };
        liveDebug.emit(ev);
        // eslint-disable-next-line no-console
        console.log(`[debugLabel] ${label}`);
    };
}
