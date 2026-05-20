/**
 * Thin WebSocket transport. Knows nothing about protobuf, players, time sync,
 * sequence gates, or visual effects — those live in NetworkController.
 *
 * Resolves the WebSocket URL from `location.hostname` and reuses a sessionId
 * stored in localStorage so this client has a stable identity across reloads.
 */

export interface ServerConnectionCallbacks {
    onOpen: () => void;
    onClose: () => void;
    onMessage: (buffer: ArrayBuffer) => void;
    onError: (error: unknown) => void;
}

export default class ServerConnection {
    private ws: WebSocket | null = null;
    private readonly callbacks: ServerConnectionCallbacks;
    connected: boolean = false;
    socketId: string = "";

    constructor(callbacks: ServerConnectionCallbacks) {
        this.callbacks = callbacks;
        this.socketId = this.ensureSessionId();
    }

    connect(): Promise<void> {
        return new Promise((resolve, reject) => {
            const socketUrl = this.resolveSocketUrl();
            this.ws = new WebSocket(socketUrl);
            this.ws.binaryType = 'arraybuffer';

            this.ws.onopen = () => {
                this.connected = true;
                this.callbacks.onOpen();
                resolve();
            };

            this.ws.onclose = () => {
                this.connected = false;
                this.callbacks.onClose();
            };

            this.ws.onerror = (error) => {
                console.error('WebSocket error:', error);
                this.callbacks.onError(error);
                reject(error);
            };

            this.ws.onmessage = (event) => {
                if (event.data instanceof ArrayBuffer) {
                    this.callbacks.onMessage(event.data);
                }
            };
        });
    }

    sendBytes(buffer: Uint8Array): void {
        if (!this.connected || !this.ws) {
            return;
        }
        this.ws.send(buffer);
    }

    private resolveSocketUrl(): string {
        switch (location.hostname) {
            case 'localhost':
                return 'ws://localhost:3000/ws';
            case 'cars.puhoy.net':
                return 'wss://cars.puhoy.net/ws';
            default:
                return `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`;
        }
    }

    private ensureSessionId(): string {
        let sessionId = localStorage.getItem('sessionId');
        if (!sessionId) {
            sessionId = Math.random().toString(36).substring(2) + Date.now().toString(36);
            localStorage.setItem('sessionId', sessionId);
        }
        return sessionId;
    }
}
