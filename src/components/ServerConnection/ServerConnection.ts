/**
 * Thin WebSocket transport. Knows nothing about protobuf, players, time sync,
 * sequence gates, or visual effects — those live in NetworkController.
 *
 * Resolves the WebSocket URL from `location.hostname` and reuses a sessionId
 * stored in localStorage so this client has a stable identity across reloads.
 *
 * E52.2 — auto-reconnect: an unintentional close schedules a retry with
 * exponential backoff (1 s → 2 s → … cap 30 s, ±20% jitter, infinite
 * retries). `dispose()` closes for good. Room membership survives the drop
 * server-side (RoomStore is REST-keyed), and the E29 context fields ride on
 * every outbound PlayerState, so a successful reconnect resumes the session
 * without any explicit re-announce step.
 */

import { computeBackoffDelayMs } from '../../net/ReconnectPolicy';
import { getSessionId } from '../../net/SessionId';
import { defaultApiBaseUrl } from '../../net/apiBaseUrl';
import { ensureSessionKey, peekSessionKey } from '../../net/SessionKey';

/** E60.2 — yields the session's secret key: at once when known, else after asking the server. */
export type SessionKeyProvider = () => Promise<string | null> | string | null;

export interface ServerConnectionCallbacks {
    onOpen: () => void;
    onClose: () => void;
    onMessage: (buffer: ArrayBuffer) => void;
    onError: (error: unknown) => void;
    /** E52.3 — JSON text frames (room-event side channel). */
    onTextMessage?: (text: string) => void;
    /** E52.2 — a retry is scheduled (attempt count, delay until it fires). */
    onReconnecting?: (attempt: number, delayMs: number) => void;
    /** E52.2 — a reconnect attempt succeeded. */
    onReconnected?: () => void;
}

export default class ServerConnection {
    private ws: WebSocket | null = null;
    private readonly callbacks: ServerConnectionCallbacks;
    connected: boolean = false;
    socketId: string = "";

    private disposed = false;
    private reconnectAttempt = 0;
    private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    private everConnected = false;

    private readonly keyProvider: SessionKeyProvider;

    /**
     * E60.2 — `keyProvider` resolves the session's secret key before each
     * connect; the server closes a socket that does not present it.
     */
    constructor(callbacks: ServerConnectionCallbacks, keyProvider?: SessionKeyProvider) {
        this.callbacks = callbacks;
        this.socketId = this.ensureSessionId();
        this.keyProvider = keyProvider
            ?? (() => peekSessionKey(this.socketId) ?? ensureSessionKey(defaultApiBaseUrl(), this.socketId));
    }

    connect(): Promise<void> {
        return new Promise((resolve, reject) => {
            this.openSocket(resolve, reject);
        });
    }

    /** E52.2 — close for good; no further retries. */
    dispose(): void {
        this.disposed = true;
        this.clearReconnectTimer();
        this.ws?.close();
    }

    /**
     * E52.2 — probe hook: drop the socket as if the network died. The
     * close is NOT marked intentional, so the normal backoff/reconnect
     * path runs. Not called by gameplay code.
     */
    forceDrop(): void {
        this.ws?.close();
    }

    sendBytes(buffer: Uint8Array): void {
        if (!this.connected || !this.ws) {
            return;
        }
        this.ws.send(buffer);
    }

    private openSocket(resolveFirst?: () => void, rejectFirst?: (e: unknown) => void): void {
        // E60.2 — the key first (one REST call per page load, then cached).
        // Without it (server unreachable) the connect is still attempted,
        // fails, and the normal backoff asks again.
        // A key that is already known opens the socket in the same tick.
        let pending: Promise<string | null> | string | null;
        try { pending = this.keyProvider(); } catch { pending = null; }
        if (typeof pending === 'string' || !pending) {
            this.openSocketWithKey(typeof pending === 'string' ? pending : null, resolveFirst, rejectFirst);
            return;
        }
        void (pending as Promise<string | null>).catch(() => null).then((key) => {
            if (this.disposed) return;
            this.openSocketWithKey(key, resolveFirst, rejectFirst);
        });
    }

    private openSocketWithKey(key: string | null, resolveFirst?: () => void, rejectFirst?: (e: unknown) => void): void {
        if (!key) {
            // E60.3 — the server turns a keyless socket away, so do not
            // open one. No key means the server could not be asked (try
            // again with the usual backoff) or it refused this session id.
            rejectFirst?.(new Error('no session key'));
            this.scheduleReconnect();
            return;
        }
        const socketUrl = this.resolveSocketUrl(key);
        this.ws = new WebSocket(socketUrl);
        this.ws.binaryType = 'arraybuffer';

        this.ws.onopen = () => {
            this.connected = true;
            const wasReconnect = this.everConnected;
            this.everConnected = true;
            this.reconnectAttempt = 0;
            if (wasReconnect) {
                this.callbacks.onReconnected?.();
            } else {
                this.callbacks.onOpen();
            }
            resolveFirst?.();
        };

        this.ws.onclose = () => {
            const wasConnected = this.connected;
            this.connected = false;
            if (wasConnected) this.callbacks.onClose();
            if (!this.disposed) this.scheduleReconnect();
        };

        this.ws.onerror = (error) => {
            console.error('WebSocket error:', error);
            this.callbacks.onError(error);
            rejectFirst?.(error);
        };

        this.ws.onmessage = (event) => {
            if (event.data instanceof ArrayBuffer) {
                this.callbacks.onMessage(event.data);
            } else if (typeof event.data === 'string') {
                // E52.3 — room-event side channel. Pre-E52 clients
                // dropped text frames here, which keeps this additive.
                this.callbacks.onTextMessage?.(event.data);
            }
        };
    }

    private scheduleReconnect(): void {
        if (this.reconnectTimer !== null) return; // already scheduled
        this.reconnectAttempt += 1;
        const delayMs = computeBackoffDelayMs(this.reconnectAttempt);
        this.callbacks.onReconnecting?.(this.reconnectAttempt, delayMs);
        this.reconnectTimer = setTimeout(() => {
            this.reconnectTimer = null;
            if (this.disposed) return;
            this.openSocket();
        }, delayMs);
    }

    private clearReconnectTimer(): void {
        if (this.reconnectTimer !== null) {
            clearTimeout(this.reconnectTimer);
            this.reconnectTimer = null;
        }
    }

    private resolveSocketUrl(key: string | null): string {
        // E52.3 — announce the session id at connect time so the server
        // can map sessionId → socket for room-event pushes BEFORE the
        // first PlayerState arrives.
        const q = `?session=${encodeURIComponent(this.socketId)}${key ? `&key=${encodeURIComponent(key)}` : ''}`;
        switch (location.hostname) {
            case 'localhost':
                return `ws://localhost:3000/ws${q}`;
            case 'cars.puhoy.net':
                return `wss://cars.puhoy.net/ws${q}`;
            default:
                return `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws${q}`;
        }
    }

    private ensureSessionId(): string {
        // E52.3 — unified identity: the SAME per-tab id (E28 SessionId)
        // as the REST layer. The old localStorage id was shared across
        // tabs, so two tabs of one browser collided on the wire (same
        // PlayerState.id, same temp roomId — they saw each other in
        // "private" temp sessions and overwrote each other's remote
        // entry). Per-tab everywhere fixes that and lets the server key
        // room pushes by the REST sessionId.
        return getSessionId();
    }
}
