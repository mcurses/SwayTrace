/**
 * S43.1 — canvas memory accounting (pure).
 *
 * Canvas backing stores cost width × height × 4 bytes (RGBA). On iOS
 * Safari the per-page canvas budget is finite (historically ~256–384
 * MB); exceeding it causes silent backing-store eviction and
 * re-rasterization stalls. This module turns a flat list of canvas
 * dimensions into the per-category report used by
 * `AgentFacade.dumpCanvasMemory()` and the post-track-load live-debug
 * emit.
 */

export interface CanvasMemEntry {
    category: string;
    width: number;
    height: number;
    /** Precomputed byte count (e.g. TiledCanvas allocated tiles).
     *  When present it wins over width × height × 4; width/height are
     *  then informational only (pass the logical grid size). */
    bytes?: number;
}

export interface CanvasMemCategory {
    category: string;
    count: number;
    bytes: number;
}

export interface CanvasMemReport {
    categories: CanvasMemCategory[];
    totalBytes: number;
    /** MiB, rounded to one decimal. */
    totalMB: number;
}

export function summarizeCanvasMemory(entries: readonly CanvasMemEntry[]): CanvasMemReport {
    const byCategory = new Map<string, CanvasMemCategory>();
    let totalBytes = 0;
    for (const e of entries) {
        const bytes = e.bytes ?? (e.width > 0 && e.height > 0 ? e.width * e.height * 4 : 0);
        if (bytes <= 0) continue;
        totalBytes += bytes;
        const cat = byCategory.get(e.category);
        if (cat) {
            cat.count++;
            cat.bytes += bytes;
        } else {
            byCategory.set(e.category, { category: e.category, count: 1, bytes });
        }
    }
    const categories = [...byCategory.values()].sort((a, b) => b.bytes - a.bytes);
    return {
        categories,
        totalBytes,
        totalMB: Math.round((totalBytes / (1024 * 1024)) * 10) / 10,
    };
}
