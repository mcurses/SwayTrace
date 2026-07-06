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

    constructor(callbacks: ServerConnectionCallbacks) {
        this.callbacks = callbacks;
        this.socketId = this.ensureSessionId();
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
        const socketUrl = this.resolveSocketUrl();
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

    private resolveSocketUrl(): string {
        // E52.3 — announce the session id at connect time so the server
        // can map sessionId → socket for room-event pushes BEFORE the
        // first PlayerState arrives.
        const q = `?session=${encodeURIComponent(this.socketId)}`;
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
