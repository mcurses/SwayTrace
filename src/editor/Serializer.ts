import { TrackBundle, EditorState } from './EditorState';

export class Serializer {
    private static readonly STORAGE_KEY = 'customTracks';
    private static readonly CORRUPT_BACKUP_PREFIX = 'customTracks.corrupt-backup.';

    /**
     * Read the stored track list without hiding a broken store.
     * `corruptRaw` is the raw string when the store exists but cannot be
     * used (parse error, or not an array); callers that WRITE must not
     * overwrite it without backing it up first.
     */
    private static readStore(): { bundles: TrackBundle[]; corruptRaw: string | null } {
        let data: string | null;
        try {
            data = localStorage.getItem(this.STORAGE_KEY);
        } catch (error) {
            console.error('Failed to read tracks from localStorage:', error);
            return { bundles: [], corruptRaw: null };
        }
        if (!data) return { bundles: [], corruptRaw: null };
        try {
            const bundles = JSON.parse(data);
            if (Array.isArray(bundles)) return { bundles, corruptRaw: null };
        } catch (error) {
            console.error('Failed to parse tracks from localStorage:', error);
        }
        return { bundles: [], corruptRaw: data };
    }

    /**
     * Before a write replaces an unreadable store, keep the raw string
     * under a side key so the tracks in it can still be recovered by hand.
     * Returns false when the copy could not be made; the caller must then
     * NOT write.
     */
    private static backUpCorruptStore(raw: string): boolean {
        try {
            localStorage.setItem(`${this.CORRUPT_BACKUP_PREFIX}${Date.now()}`, raw);
            return true;
        } catch (error) {
            console.error('Could not back up the unreadable track store; refusing to overwrite it:', error);
            return false;
        }
    }

    private static alertUser(message: string): void {
        try {
            if (typeof window !== 'undefined' && typeof window.alert === 'function') {
                window.alert(message);
            }
        } catch { /* alert can throw in some sandboxes; nothing to do */ }
    }

    /**
     * Persist one bundle. Returns true only when the bundle is actually in
     * storage afterwards; callers that tell the user "Saved" must check it.
     */
    public static saveToLocalStorage(bundle: TrackBundle): boolean {
        const store = this.readStore();
        if (store.corruptRaw !== null && !this.backUpCorruptStore(store.corruptRaw)) {
            this.alertUser('Track save failed: the stored track list is unreadable and could not be backed up. Export this track to a file so it is not lost.');
            return false;
        }
        const updated = store.bundles.filter(b => b.id !== bundle.id);
        updated.push(bundle);
        const payload = JSON.stringify(updated);
        try {
            localStorage.setItem(this.STORAGE_KEY, payload);
            return true;
        } catch (error) {
            // QuotaExceededError (private mode, full storage) is the
            // common failure here.
            const isQuota = typeof DOMException !== 'undefined'
                && error instanceof DOMException
                && (error.name === 'QuotaExceededError' || error.code === 22 || error.code === 1014);
            if (isQuota) {
                console.error(`Track save failed: localStorage quota exceeded (~${(payload.length / 1024).toFixed(0)}KB needed). Free up old tracks or export to file.`);
                this.alertUser('Track save failed — browser storage is full. Delete old tracks or export them to file before saving more.');
            } else {
                console.error('Failed to save track to localStorage:', error);
            }
            return false;
        }
    }

    public static loadAllFromLocalStorage(): TrackBundle[] {
        return this.readStore().bundles;
    }

    public static loadFromLocalStorage(id: string): TrackBundle | null {
        const bundles = this.loadAllFromLocalStorage();
        return bundles.find(b => b.id === id) || null;
    }

    public static deleteFromLocalStorage(id: string): void {
        try {
            const store = this.readStore();
            // Nothing readable to delete from; never replace an unreadable store with [].
            if (store.corruptRaw !== null) return;
            const filtered = store.bundles.filter(b => b.id !== id);
            localStorage.setItem(this.STORAGE_KEY, JSON.stringify(filtered));
        } catch (error) {
            console.error('Failed to delete track from localStorage:', error);
        }
    }

    public static exportToFile(bundle: TrackBundle): void {
        try {
            const json = JSON.stringify(bundle, null, 2);
            const blob = new Blob([json], { type: 'application/json' });
            const url = URL.createObjectURL(blob);
            
            const a = document.createElement('a');
            a.href = url;
            a.download = `${bundle.name.replace(/[^a-z0-9]/gi, '_').toLowerCase()}.json`;
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            
            URL.revokeObjectURL(url);
        } catch (error) {
            console.error('Failed to export track:', error);
        }
    }

    public static async importFromFile(file: File): Promise<TrackBundle> {
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            
            reader.onload = (e) => {
                try {
                    const json = e.target?.result as string;
                    const bundle = JSON.parse(json) as TrackBundle;
                    
                    // Validate bundle structure
                    if (!this.validateBundle(bundle)) {
                        throw new Error('Invalid track bundle format');
                    }
                    
                    // Generate new ID to avoid conflicts
                    bundle.id = 'imported_' + Math.random().toString(36).substr(2, 9);
                    bundle.updatedAt = Date.now();
                    
                    resolve(bundle);
                } catch (error) {
                    const msg = error instanceof Error ? error.message : String(error);
                    reject(new Error('Failed to parse track file: ' + msg));
                }
            };
            
            reader.onerror = () => {
                reject(new Error('Failed to read file'));
            };
            
            reader.readAsText(file);
        });
    }

    private static validateBundle(bundle: any): bundle is TrackBundle {
        return (
            typeof bundle === 'object' &&
            typeof bundle.version === 'number' &&
            typeof bundle.id === 'string' &&
            typeof bundle.name === 'string' &&
            typeof bundle.mapSize === 'object' &&
            typeof bundle.mapSize.width === 'number' &&
            typeof bundle.mapSize.height === 'number' &&
            Array.isArray(bundle.centerPath) &&
            typeof bundle.defaultWidth === 'number' &&
            Array.isArray(bundle.widthProfile) &&
            typeof bundle.resampleN === 'number' &&
            (bundle.applyAutoShrink === undefined || typeof bundle.applyAutoShrink === 'boolean') &&
            typeof bundle.derived === 'object' &&
            typeof bundle.createdAt === 'number' &&
            typeof bundle.updatedAt === 'number'
        );
    }

    public static createEmptyBundle(): TrackBundle {
        const now = Date.now();
        return {
            version: 1,
            id: 'custom_' + Math.random().toString(36).substr(2, 9),
            name: 'New Track',
            mapSize: { width: 5000, height: 4000 },
            background: 'starField',
            centerPath: [],
            defaultWidth: 120,
            widthProfile: [],
            resampleN: 256,
            applyAutoShrink: true,
            derived: {},
            createdAt: now,
            updatedAt: now
        };
    }
}
