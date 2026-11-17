/**
 * A stand-in for a WebGL2 context and its canvas, for unit tests that
 * exercise bookkeeping around GL (context loss, texture cache, upload
 * counting) without a GPU. It draws nothing: every GL call is recorded
 * by name and answers with the smallest value that keeps callers going.
 */

export interface FakeGLCanvas {
    width: number;
    height: number;
    getContext(kind: string): unknown;
    addEventListener(type: string, fn: (e: Event) => void): void;
    removeEventListener(type: string, fn: (e: Event) => void): void;
    /** Fire `webglcontextlost` / `webglcontextrestored` the way a browser would. */
    fire(type: 'webglcontextlost' | 'webglcontextrestored'): { defaultPrevented: boolean };
    /** Names of the GL functions called so far, in order. */
    calls: string[];
    /** How often a GL function was called. */
    count(name: string): number;
}

export function createFakeGLCanvas(): FakeGLCanvas {
    const calls: string[] = [];
    const listeners = new Map<string, ((e: Event) => void)[]>();
    let lost = false;
    let nextConstant = 1;
    const constants = new Map<string, number>();

    const gl = new Proxy({}, {
        get(_target, prop): unknown {
            if (typeof prop !== 'string') return undefined;
            // GL constants are upper case (TEXTURE_2D, RGBA, …): a distinct number each.
            if (/^[A-Z0-9_]+$/.test(prop)) {
                if (!constants.has(prop)) constants.set(prop, nextConstant++);
                return constants.get(prop);
            }
            return (..._args: unknown[]): unknown => {
                calls.push(prop);
                if (prop === 'isContextLost') return lost;
                if (prop.startsWith('create')) return { kind: prop };
                if (prop === 'getShaderParameter' || prop === 'getProgramParameter') return true;
                if (prop === 'getAttribLocation') return 0;
                if (prop === 'getUniformLocation') return { kind: 'uniform' };
                if (prop === 'checkFramebufferStatus') return constants.get('FRAMEBUFFER_COMPLETE') ?? 0;
                if (prop === 'getExtension') return null;
                return undefined;
            };
        },
    });

    return {
        width: 0,
        height: 0,
        getContext: (kind: string) => (kind === 'webgl2' ? gl : null),
        addEventListener(type, fn) {
            listeners.set(type, [...(listeners.get(type) ?? []), fn]);
        },
        removeEventListener(type, fn) {
            listeners.set(type, (listeners.get(type) ?? []).filter((f) => f !== fn));
        },
        fire(type) {
            lost = type === 'webglcontextlost';
            const event = { type, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
            for (const fn of listeners.get(type) ?? []) fn(event as unknown as Event);
            return { defaultPrevented: event.defaultPrevented };
        },
        calls,
        count: (name: string) => calls.filter((c) => c === name).length,
    };
}
