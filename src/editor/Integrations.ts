import { TrackBundle } from './EditorState';
import { Serializer } from './Serializer';
import { BoundsGenerator } from './BoundsGenerator';
import { EDITOR_TO_WORLD_SCALE } from '../config/Scale';
import { TestDriveCopy } from './testDriveCopy';

export class Integrations {
    public static mergeCustomTracksIntoTrackData(TrackData: { tracks: Array<{ name: string }> }): void {
        const customBundles = Serializer.loadAllFromLocalStorage();

        for (const bundle of customBundles) {
            // Ensure bundle has valid bounds
            if (!bundle.derived.bounds || bundle.derived.bounds.length === 0) {
                Integrations.rebuildDerived(bundle);
                Serializer.saveToLocalStorage(bundle);
            }
            Integrations.upsertTrackEntry(TrackData, bundle);
        }

        // E63.6 — a track being test driven replaces its stored entry (or is
        // added when it was never stored). It is never written to storage.
        const testCopy = TestDriveCopy.get();
        if (testCopy) {
            if (!testCopy.derived.bounds || testCopy.derived.bounds.length === 0) {
                Integrations.rebuildDerived(testCopy);
            }
            Integrations.upsertTrackEntry(TrackData, testCopy);
        }
    }

    private static rebuildDerived(bundle: TrackBundle): void {
        const result = BoundsGenerator.generateBoundsFromInput({
            centerPath: bundle.centerPath,
            defaultWidth: bundle.defaultWidth,
            widthProfile: bundle.widthProfile,
            resampleN: bundle.resampleN,
            applyAutoShrink: bundle.applyAutoShrink ?? true
        });
        bundle.derived.bounds = result.bounds;
        bundle.derived.checkpoints = result.checkpoints;
        bundle.derived.timestamp = Date.now();
    }

    /** Convert a bundle to a TrackData entry (world units) and add or replace it. */
    private static upsertTrackEntry(TrackData: { tracks: Array<{ name: string }> }, bundle: TrackBundle): void {
        const s = EDITOR_TO_WORLD_SCALE;
        const scaledBounds = (bundle.derived.bounds ?? []).map(ring =>
            ring.map(point => [point[0] * s, point[1] * s])
        );
        const trackEntry = {
            name: bundle.id, // Use ID as internal name
            background: bundle.background,
            bounds: scaledBounds,
            mapSize: {
                width: Math.round(bundle.mapSize.width * s),
                height: Math.round(bundle.mapSize.height * s)
            }
        };
        const existing = TrackData.tracks.find((t) => t.name === bundle.id);
        if (!existing) {
            TrackData.tracks.push(trackEntry);
        } else {
            Object.assign(existing, trackEntry);
        }
    }

    public static getCustomTrackDisplayName(trackId: string): string {
        const bundle = Integrations.getPlayableTrackBundle(trackId);
        return bundle ? bundle.name : trackId;
    }

    public static isCustomTrack(trackName: string): boolean {
        return trackName.startsWith('custom_')
            || trackName.startsWith('imported_')
            || trackName.startsWith('shared_');
    }

    /** The stored track. Track manager, publishing and the editor read this. */
    public static getCustomTrackBundle(trackId: string): TrackBundle | null {
        return Serializer.loadFromLocalStorage(trackId);
    }

    /**
     * E63.6 — the track as the play side should drive it: the editor's
     * unsaved copy while it is being test driven, else the stored track.
     */
    public static getPlayableTrackBundle(trackId: string): TrackBundle | null {
        return TestDriveCopy.forId(trackId) ?? Serializer.loadFromLocalStorage(trackId);
    }

    public static prepareForPlayMode(bundle: TrackBundle): {
        bounds: number[][][];
        finishLine?: { a: { x: number; y: number }; b: { x: number; y: number } };
        spawnPosition: { x: number; y: number; angle: number };
    } {
        // Ensure bounds are available and up to date
        let bounds = bundle.derived.bounds;
        if (!bounds || bounds.length === 0 || 
            !bundle.derived.timestamp || 
            bundle.derived.timestamp < bundle.updatedAt) {
            
            // Rebuild bounds deterministically
            const result = BoundsGenerator.generateBoundsFromInput({
                centerPath: bundle.centerPath,
                defaultWidth: bundle.defaultWidth,
                widthProfile: bundle.widthProfile,
                resampleN: bundle.resampleN,
                applyAutoShrink: bundle.applyAutoShrink ?? true
            });
            bounds = result.bounds;
            
            // Update bundle (caller should persist if needed)
            bundle.derived.bounds = bounds;
            bundle.derived.checkpoints = result.checkpoints;
            bundle.derived.timestamp = Date.now();
        }
        
        // Default spawn position (center of map) - scale to world units
        const s = EDITOR_TO_WORLD_SCALE;
        let spawnPosition = {
            x: (bundle.mapSize.width / 2) * s,
            y: (bundle.mapSize.height / 2) * s,
            angle: 0
        };
        
        // If finish line exists, spawn there
        if (bundle.finishLine) {
            const finishCenter = {
                x: (bundle.finishLine.a.x + bundle.finishLine.b.x) / 2,
                y: (bundle.finishLine.a.y + bundle.finishLine.b.y) / 2
            };
            
            // Calculate angle from finish line direction
            const dx = bundle.finishLine.b.x - bundle.finishLine.a.x;
            const dy = bundle.finishLine.b.y - bundle.finishLine.a.y;
            const angle = Math.atan2(dy, dx) + Math.PI / 2; // Perpendicular to finish line
            
            spawnPosition = {
                x: finishCenter.x * s,
                y: finishCenter.y * s,
                angle
            };
        }
        
        return {
            bounds,
            finishLine: bundle.finishLine,
            spawnPosition
        };
    }
}
