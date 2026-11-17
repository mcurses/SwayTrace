/**
 * Test helper: jest runs these suites without a DOM, so a test that needs
 * `document.createElement('canvas')` installs a fake document for its
 * duration. One place for the casts that this takes.
 */
type GlobalWithDocument = { document?: unknown };

/** Installs a fake `document` whose createElement is the given function. Returns the undo. */
export function installFakeDocument(createElement: (tag: string) => unknown): () => void {
    const g = globalThis as unknown as GlobalWithDocument;
    const had = 'document' in g;
    const saved = g.document;
    g.document = { createElement };
    return () => {
        if (had) g.document = saved;
        else delete g.document;
    };
}

/** A fake canvas object, typed as the canvas the code under test asks for. */
export function asCanvas(fake: object): HTMLCanvasElement {
    return fake as unknown as HTMLCanvasElement;
}

/** The fake behind a canvas the code under test handed back. */
export function asFake<T>(canvas: HTMLCanvasElement): T {
    return canvas as unknown as T;
}
