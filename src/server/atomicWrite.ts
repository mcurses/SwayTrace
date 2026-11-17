/**
 * E60.1 — write a file so a crash or a concurrent reader never sees a
 * half-written one: write a sibling temp file, then rename over the
 * target (atomic on the same filesystem).
 */

import { renameSync, unlinkSync, writeFileSync } from 'node:fs';

let counter = 0;

export function writeFileAtomic(dest: string, data: string): void {
    const tmp = `${dest}.${process.pid}.${counter++}.tmp`;
    try {
        writeFileSync(tmp, data);
        renameSync(tmp, dest);
    } catch (err) {
        try { unlinkSync(tmp); } catch { /* nothing to clean up */ }
        throw err;
    }
}
