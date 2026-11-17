import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';

/**
 * E52.2 — auto-reconnect transport tests. WebSocket / localStorage /
 * location are stubbed; timers are fake so the backoff schedule is
 * asserted deterministically.
 */

class MockWebSocket {
    static instances: MockWebSocket[] = [];
    static OPEN = 1;
    url: string;
    binaryType = '';
    readyState = 0;
    onopen: (() => void) | null = null;
    onclose: (() => void) | null = null;
    onerror: ((e: unknown) => void) | null = null;
    onmessage: ((e: { data: unknown }) => void) | null = null;
    sent: unknown[] = [];
    constructor(url: string) {
        this.url = url;
        MockWebSocket.instances.push(this);
    }
    send(data: unknown): void { this.sent.push(data); }
    close(): void {
        this.readyState = 3;
        this.onclose?.();
    }
    // test helpers
    serverOpen(): void { this.readyState = 1; this.onopen?.(); }
    serverDrop(): void { this.readyState = 3; this.onclose?.(); }
}

function makeCallbacks() {
    return {
        onOpen: jest.fn(),
        onClose: jest.fn(),
        onMessage: jest.fn(),
        onError: jest.fn(),
        onReconnecting: jest.fn(),
        onReconnected: jest.fn(),
    };
}

describe('ServerConnection auto-reconnect (E52.2)', () => {
    let ServerConnection: any;

    beforeEach(async () => {
        jest.useFakeTimers();
        MockWebSocket.instances = [];
        (global as any).WebSocket = MockWebSocket;
        (global as any).location = { hostname: 'localhost', protocol: 'http:', host: 'localhost:9000' };
        const store: Record<string, string> = {};
        (global as any).localStorage = {
            getItem: (k: string) => store[k] ?? null,
            setItem: (k: string, v: string) => { store[k] = v; },
        };
        // Fresh module instance per test (module has no state, but be safe).
        ServerConnection = (await import('../ServerConnection')).default;
    });

    afterEach(() => {
        jest.useRealTimers();
        delete (global as any).WebSocket;
        delete (global as any).location;
        delete (global as any).localStorage;
    });

    it('reconnects after an unintentional close with backoff', () => {
        const cb = makeCallbacks();
        const conn = new ServerConnection(cb, () => 'testkey');
        const p = conn.connect();
        MockWebSocket.instances[0].serverOpen();

        // Drop the connection (not intentional).
        MockWebSocket.instances[0].serverDrop();
        expect(cb.onClose).toHaveBeenCalledTimes(1);
        expect(cb.onReconnecting).toHaveBeenCalledTimes(1);
        expect(MockWebSocket.instances.length).toBe(1); // not yet — waiting for backoff

        // First backoff ≤ 1.2 s (base 1000 + 20% jitter).
        jest.advanceTimersByTime(1300);
        expect(MockWebSocket.instances.length).toBe(2);

        MockWebSocket.instances[1].serverOpen();
        expect(cb.onReconnected).toHaveBeenCalledTimes(1);
        expect(conn.connected).toBe(true);
        return p;
    });

    it('keeps retrying with growing delay while the socket fails', () => {
        const cb = makeCallbacks();
        const conn = new ServerConnection(cb, () => 'testkey');
        conn.connect();
        MockWebSocket.instances[0].serverOpen();
        MockWebSocket.instances[0].serverDrop();

        // Attempt 1 fires within 1.3 s, immediately drops again.
        jest.advanceTimersByTime(1300);
        expect(MockWebSocket.instances.length).toBe(2);
        MockWebSocket.instances[1].serverDrop();

        // Attempt 2: needs up to 2.4 s (2000 ± 20%). Not before 1.5 s...
        jest.advanceTimersByTime(1500);
        const countAfter1500 = MockWebSocket.instances.length;
        jest.advanceTimersByTime(1000);
        expect(MockWebSocket.instances.length).toBe(3);
        expect(countAfter1500).toBeLessThanOrEqual(3);
        expect(cb.onReconnecting).toHaveBeenCalledTimes(2);
        expect(conn.connected).toBe(false);
    });

    it('resets the attempt counter after a successful reconnect', () => {
        const cb = makeCallbacks();
        const conn = new ServerConnection(cb, () => 'testkey');
        conn.connect();
        MockWebSocket.instances[0].serverOpen();
        MockWebSocket.instances[0].serverDrop();
        jest.advanceTimersByTime(1300);
        MockWebSocket.instances[1].serverOpen(); // success → counter reset

        MockWebSocket.instances[1].serverDrop();
        // Next reconnect should again be attempt 1 (≤ 1.2 s), not attempt 2.
        jest.advanceTimersByTime(1300);
        expect(MockWebSocket.instances.length).toBe(3);
        expect(cb.onReconnecting).toHaveBeenLastCalledWith(1, expect.any(Number));
    });

    it('does NOT reconnect after dispose()', () => {
        const cb = makeCallbacks();
        const conn = new ServerConnection(cb, () => 'testkey');
        conn.connect();
        MockWebSocket.instances[0].serverOpen();

        conn.dispose();
        expect(cb.onClose).toHaveBeenCalledTimes(1);
        jest.advanceTimersByTime(60000);
        expect(MockWebSocket.instances.length).toBe(1);
        expect(cb.onReconnecting).not.toHaveBeenCalled();
    });

    it('forceDrop() closes the socket but keeps retrying (probe hook)', () => {
        const cb = makeCallbacks();
        const conn = new ServerConnection(cb, () => 'testkey');
        conn.connect();
        MockWebSocket.instances[0].serverOpen();

        conn.forceDrop();
        jest.advanceTimersByTime(1300);
        expect(MockWebSocket.instances.length).toBe(2);
    });

    it('E60.2 — presents the session key in the socket URL', () => {
        const conn = new ServerConnection(makeCallbacks(), () => 'k/1');
        conn.connect();
        expect(MockWebSocket.instances[0].url).toMatch(/\?session=[^&]+&key=k%2F1$/);
        conn.dispose();
    });

    it('E60.2 — waits for a key that is still being fetched, and not at all after dispose()', async () => {
        let deliver: (k: string | null) => void = () => {};
        const conn = new ServerConnection(makeCallbacks(), () => new Promise<string | null>((r) => { deliver = r; }));
        conn.connect();
        expect(MockWebSocket.instances.length).toBe(0);
        deliver('later');
        await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
        expect(MockWebSocket.instances.length).toBe(1);
        expect(MockWebSocket.instances[0].url).toContain('&key=later');
        conn.dispose();

        const gone = new ServerConnection(makeCallbacks(), () => new Promise<string | null>((r) => { deliver = r; }));
        gone.connect();
        gone.dispose();
        deliver('too-late');
        await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
        expect(MockWebSocket.instances.length).toBe(1);
    });

    it('E60.3 — without a key no socket is opened; it asks again with the usual backoff', () => {
        const cb = makeCallbacks();
        let key: string | null = null;
        const conn = new ServerConnection(cb, () => key);
        conn.connect().catch(() => { /* first attempt has no key */ });
        expect(MockWebSocket.instances.length).toBe(0);
        expect(cb.onReconnecting).toHaveBeenCalledTimes(1);

        key = 'now-known';
        jest.advanceTimersByTime(1300);
        expect(MockWebSocket.instances.length).toBe(1);
        expect(MockWebSocket.instances[0].url).toContain('&key=now-known');
        conn.dispose();
    });
});
