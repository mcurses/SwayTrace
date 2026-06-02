/**
 * P056 / P059 — per-frame jitter ring buffer + 'J' hotkey + continuous
 * stream to liveDebug. Extracted from WorldRenderer in E35.1.
 *
 * `capture()` is called once per render frame with a snapshot entry.
 * The ring keeps the most-recent N frames (default 240 ≈ 4s @ 60fps)
 * for the manual hotkey dump. The optional stream flushes the buffer
 * to liveDebug every JITTER_STREAM_MS when debug=1 is on (so the user
 * can scroll the log post-hoc instead of having to tap J at the right
 * moment).
 *
 * Owner: WorldRenderer holds a single instance; calls `setupHotkey()`
 * on first frame; calls `capture(entry, debugOn)` per frame.
 */
import { liveDebug } from '../../debug/LiveDebugStream';

export interface JitterEntry {
    t: number;
    dtRender: number;
    dtStep: number;
    carX: number | null;
    carY: number | null;
    carA: number | null;
    camX: number;
    camY: number;
    playerLayer: number;
    rawTx: number;
    rawTy: number;
    txFloor: number;
    tyFloor: number;
    subX: number;
    subY: number;
    worldScale: number;
    layerFactor: number;
}

const DEFAULT_RING_MAX = 240;
const JITTER_STREAM_MS = 500;
const JITTER_STREAM_FRAMES = 64;

export class JitterDiagnostics {
    private ring: JitterEntry[] = [];
    private ringMax: number;
    private markCounter = 0;
    private hotkeyRegistered = false;
    private streamBuf: JitterEntry[] = [];
    private streamLastFlushT = 0;
    private streamCounter = 0;

    constructor(ringMax: number = DEFAULT_RING_MAX) {
        this.ringMax = ringMax;
    }

    /**
     * P056 — register the 'J' hotkey once. Idempotent. Accepts BOTH the
     * layout-mapped 'j' character (e.key) AND the physical KeyJ position
     * (e.code) so Colemak/Dvorak users who press the labelled J get the
     * same behaviour as QWERTY users.
     */
    setupHotkey(): void {
        if (this.hotkeyRegistered || typeof window === 'undefined') return;
        this.hotkeyRegistered = true;
        window.addEventListener('keydown', (e) => {
            if (e.metaKey || e.ctrlKey || e.altKey) return;
            // P091 — don't fire when typing in any input.
            const t = e.target as HTMLElement | null;
            const tag = t?.tagName;
            if (tag === 'INPUT' || tag === 'TEXTAREA' || t?.isContentEditable === true) return;
            if (e.key === 'j' || e.key === 'J' || e.code === 'KeyJ') {
                this.dump();
            }
        });
    }

    isHotkeyRegistered(): boolean {
        return this.hotkeyRegistered;
    }

    /** P056 — manual ring dump, fires on the J hotkey. */
    dump(): void {
        this.markCounter++;
        const enabled = liveDebug.enabled();
        // eslint-disable-next-line no-console
        console.log(`[jitterMark #${this.markCounter}] ${this.ring.length} frames captured · liveDebug=${enabled ? 'ON' : 'OFF'}`);
        if (this.ring.length === 0) return;
        liveDebug.emit({
            t: performance.now(),
            kind: 'jitterMark',
            markId: this.markCounter,
            framesCaptured: this.ring.length,
            // Copy so the live ring keeps mutating safely.
            frames: this.ring.slice(),
        });
    }

    /**
     * Called once per render frame. Appends to the ring; if `debugOn`,
     * also appends to the continuous stream and flushes to liveDebug
     * every JITTER_STREAM_MS.
     */
    capture(entry: JitterEntry, debugOn: boolean, tNow: number): void {
        this.ring.push(entry);
        if (this.ring.length > this.ringMax) this.ring.shift();
        if (!debugOn) return;
        this.streamBuf.push(entry);
        if (this.streamBuf.length > JITTER_STREAM_FRAMES) this.streamBuf.shift();
        if (tNow - this.streamLastFlushT >= JITTER_STREAM_MS) {
            this.streamCounter++;
            liveDebug.emit({
                t: tNow,
                kind: 'jitterStream',
                streamId: this.streamCounter,
                frames: this.streamBuf.slice(),
            });
            this.streamBuf.length = 0;
            this.streamLastFlushT = tNow;
        }
    }
}
