import type { TrackBundle } from './EditorState';

/**
 * Browser storage for creators' tracks: one localStorage entry per track
 * plus an index, so one bad write or a full quota can only ever affect the
 * single track being written.
 *
 * Layout
 *   customTracks.track.<id>          one TrackBundle as JSON
 *   customTracks.index               {"version":2,"ids":[...],"migratedFrom"?,"migratedAt"?}
 *   customTracks                     the OLD single array. Never written by
 *                                    the new layout; after migration it is
 *                                    the untouched backup copy.
 *   customTracks.corrupt-backup.*    raw values kept before anything
 *                                    unreadable is replaced
 *
 * The entries are the truth; the index only gives the order. Any entry the
 * index misses is still listed (found by scanning keys), and index lines
 * whose entry is gone are kept, never pruned, so no drift can drop a track.
 *
 * Migration runs on the first storage call that finds the old array but no
 * index. It copies each track to its own entry (never overwriting an entry
 * that already exists), then writes the index as the commit point. If any
 * write fails, every entry it copied is removed again and the old array keeps
 * serving all tracks; the next storage call tries again.
 */

export const LEGACY_KEY = 'customTracks';
export const INDEX_KEY = 'customTracks.index';
export const ENTRY_PREFIX = 'customTracks.track.';
export const CORRUPT_BACKUP_PREFIX = 'customTracks.corrupt-backup.';

const INDEX_VERSION = 2;

interface TrackIndex {
    version: number;
    ids: string[];
    migratedFrom?: string;
    migratedAt?: number;
}

type IndexState = { kind: 'missing' } | { kind: 'unreadable' } | { kind: 'ok'; ids: string[] };
type LegacyState = { kind: 'missing' } | { kind: 'unreadable' } | { kind: 'ok'; bundles: TrackBundle[] };
type EntryState = { kind: 'missing' } | { kind: 'unreadable'; raw: string } | { kind: 'ok'; bundle: TrackBundle };
type Mode = 'migrated' | 'legacy';

export function entryKey(id: string): string {
    return `${ENTRY_PREFIX}${id}`;
}

function getRaw(key: string): string | null {
    try {
        return localStorage.getItem(key);
    } catch (error) {
        console.error(`Failed to read ${key} from localStorage:`, error);
        return null;
    }
}

function parseBundle(raw: string): TrackBundle | null {
    try {
        const value: unknown = JSON.parse(raw);
        if (typeof value === 'object' && value !== null && !Array.isArray(value)
            && typeof (value as { id?: unknown }).id === 'string') {
            return value as TrackBundle;
        }
    } catch { /* unreadable; the caller reports it */ }
    return null;
}

function readIndex(): IndexState {
    const raw = getRaw(INDEX_KEY);
    if (raw === null) return { kind: 'missing' };
    try {
        const value = JSON.parse(raw) as Partial<TrackIndex> | null;
        if (value && Array.isArray(value.ids) && value.ids.every(id => typeof id === 'string')) {
            return { kind: 'ok', ids: value.ids };
        }
    } catch { /* fall through */ }
    console.error('Track index is unreadable; listing tracks from their entries instead.');
    return { kind: 'unreadable' };
}

function readLegacy(): LegacyState {
    const raw = getRaw(LEGACY_KEY);
    if (raw === null || raw === '') return { kind: 'missing' };
    try {
        const value: unknown = JSON.parse(raw);
        if (Array.isArray(value)) return { kind: 'ok', bundles: value as TrackBundle[] };
    } catch { /* fall through */ }
    return { kind: 'unreadable' };
}

function readEntry(id: string): EntryState {
    const raw = getRaw(entryKey(id));
    if (raw === null) return { kind: 'missing' };
    const bundle = parseBundle(raw);
    return bundle ? { kind: 'ok', bundle } : { kind: 'unreadable', raw };
}

function scanEntryIds(): string[] {
    const ids: string[] = [];
    try {
        for (let i = 0; i < localStorage.length; i++) {
            const key = localStorage.key(i);
            if (key !== null && key.startsWith(ENTRY_PREFIX)) ids.push(key.slice(ENTRY_PREFIX.length));
        }
    } catch (error) {
        console.error('Failed to list track entries in localStorage:', error);
    }
    return ids;
}

function uniqueLegacyIds(bundles: TrackBundle[]): string[] {
    const ids: string[] = [];
    for (const b of bundles) {
        const id = (b as { id?: unknown } | null)?.id;
        if (typeof id !== 'string') {
            console.error('An old stored track has no id; it stays only in the backup copy.');
            continue;
        }
        if (!ids.includes(id)) ids.push(id);
    }
    return ids;
}

function legacyById(bundles: TrackBundle[], id: string): TrackBundle | undefined {
    return bundles.find(b => (b as { id?: unknown } | null)?.id === id);
}

function removeQuietly(keys: string[]): void {
    for (const key of keys) {
        try { localStorage.removeItem(key); } catch { /* best effort rollback */ }
    }
}

/**
 * Bring the store to the per-track layout if it still holds the old array.
 * Returns 'legacy' when that could not be done; nothing was changed then.
 */
function ensureMigrated(): Mode {
    if (readIndex().kind !== 'missing') return 'migrated';
    const legacy = readLegacy();
    // Nothing readable to move. An unreadable old array stays where it is.
    if (legacy.kind !== 'ok') return 'migrated';

    const existing = new Set(scanEntryIds());
    const legacyIds = uniqueLegacyIds(legacy.bundles);
    const written: string[] = [];
    for (const id of legacyIds) {
        if (existing.has(id)) continue; // an entry already there is newer; keep it
        const key = entryKey(id);
        try {
            localStorage.setItem(key, JSON.stringify(legacyById(legacy.bundles, id)));
            written.push(key);
        } catch (error) {
            console.error('Track storage migration ran out of room; rolled back, old track list stays in use:', error);
            removeQuietly(written);
            return 'legacy';
        }
    }
    const index: TrackIndex = {
        version: INDEX_VERSION,
        ids: [...legacyIds, ...[...existing].filter(id => !legacyIds.includes(id))],
        migratedFrom: LEGACY_KEY,
        migratedAt: Date.now(),
    };
    try {
        localStorage.setItem(INDEX_KEY, JSON.stringify(index));
    } catch (error) {
        console.error('Track storage migration could not write its index; rolled back, old track list stays in use:', error);
        removeQuietly(written);
        return 'legacy';
    }
    return 'migrated';
}

/** Index order first, then any entry the index misses. Lines are never pruned. */
function currentIndexIds(): string[] {
    const index = readIndex();
    const ids = index.kind === 'ok' ? [...index.ids] : [];
    for (const id of scanEntryIds()) if (!ids.includes(id)) ids.push(id);
    return ids;
}

function writeIndex(ids: string[]): boolean {
    try {
        localStorage.setItem(INDEX_KEY, JSON.stringify({ version: INDEX_VERSION, ids }));
        return true;
    } catch (error) {
        console.error('Failed to write the track index:', error);
        return false;
    }
}

function backUpRaw(raw: string, what: string): boolean {
    try {
        localStorage.setItem(`${CORRUPT_BACKUP_PREFIX}${Date.now()}.${what}`, raw);
        return true;
    } catch (error) {
        console.error(`Could not back up the unreadable ${what}; refusing to replace it:`, error);
        return false;
    }
}

function isQuotaError(error: unknown): boolean {
    return typeof DOMException !== 'undefined'
        && error instanceof DOMException
        && (error.name === 'QuotaExceededError' || error.code === 22 || error.code === 1014);
}

export function alertUser(message: string): void {
    try {
        if (typeof window !== 'undefined' && typeof window.alert === 'function') {
            window.alert(message);
        }
    } catch { /* alert can throw in some sandboxes; nothing to do */ }
}

export function loadAllTracks(): TrackBundle[] {
    const mode = ensureMigrated();
    const legacy = readLegacy();
    const legacyBundles = legacy.kind === 'ok' ? legacy.bundles : [];

    const order = mode === 'legacy' ? uniqueLegacyIds(legacyBundles) : [];
    const indexed = mode === 'legacy' ? scanEntryIds() : currentIndexIds();
    for (const id of indexed) if (!order.includes(id)) order.push(id);

    const result: TrackBundle[] = [];
    for (const id of order) {
        const entry = readEntry(id);
        if (entry.kind === 'ok') {
            result.push(entry.bundle);
        } else if (entry.kind === 'unreadable') {
            console.error(`Stored track "${id}" is unreadable; it is kept as is and left out of the list.`);
        } else {
            const fallback = legacyById(legacyBundles, id);
            if (fallback) result.push(fallback);
        }
    }
    return result;
}

/** One track. Reads only its own entry when it is there; otherwise the full list (old array, repairs). */
export function loadTrack(id: string): TrackBundle | null {
    if (ensureMigrated() === 'migrated') {
        const entry = readEntry(id);
        if (entry.kind === 'ok') return entry.bundle;
    }
    return loadAllTracks().find(b => b.id === id) ?? null;
}

export function saveTrack(bundle: TrackBundle): boolean {
    if (ensureMigrated() === 'legacy') {
        console.error('Track save refused: browser storage is too full to move tracks to the per-track layout.');
        alertUser('Track save failed — browser storage is full. Delete old tracks or export them to file before saving more.');
        return false;
    }
    const existing = readEntry(bundle.id);
    if (existing.kind === 'unreadable' && !backUpRaw(existing.raw, `track.${bundle.id}`)) {
        alertUser('Track save failed: the stored copy of this track is unreadable and could not be backed up. Export this track to a file so it is not lost.');
        return false;
    }
    const payload = JSON.stringify(bundle);
    try {
        localStorage.setItem(entryKey(bundle.id), payload);
    } catch (error) {
        if (isQuotaError(error)) {
            console.error(`Track save failed: localStorage quota exceeded (~${(payload.length / 1024).toFixed(0)}KB needed). Free up old tracks or export to file.`);
            alertUser('Track save failed — browser storage is full. Delete old tracks or export them to file before saving more.');
        } else {
            console.error('Failed to save track to localStorage:', error);
        }
        return false;
    }
    // The entry is stored and will be found by the key scan even if the
    // index write fails, so the save counts as done either way.
    writeIndex([...currentIndexIds().filter(id => id !== bundle.id), bundle.id]);
    return true;
}

export function deleteTrack(id: string): void {
    if (ensureMigrated() === 'legacy') {
        // The old array is still the only store; deleting from it is how a
        // creator frees the room the migration needs.
        const legacy = readLegacy();
        if (legacy.kind !== 'ok') return;
        const remaining = legacy.bundles.filter(b => (b as { id?: unknown } | null)?.id !== id);
        if (remaining.length === legacy.bundles.length) return;
        try {
            localStorage.setItem(LEGACY_KEY, JSON.stringify(remaining));
        } catch (error) {
            console.error('Failed to delete track from localStorage:', error);
        }
        return;
    }
    const entry = readEntry(id);
    if (entry.kind === 'unreadable' && !backUpRaw(entry.raw, `track.${id}`)) return;
    // Index line first: if this write fails, nothing is removed.
    if (!writeIndex(currentIndexIds().filter(x => x !== id))) return;
    if (entry.kind !== 'missing') removeQuietly([entryKey(id)]);
}
