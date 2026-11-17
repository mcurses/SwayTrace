/**
 * Pure-ish helpers for hydrating shared (`shared_*`) tracks — pulled
 * out of Game.ts in E36 so the localStorage / fetch dance is testable
 * without dragging in the whole Game graph.
 */
import { Serializer } from '../editor/Serializer';
import TrackData from '../components/Playfield/TrackData';
import { fetchSharedTrack, isSharedTrackId, localIdForShared } from '../net/TrackSharingClient';

/**
 * If the page URL has a `?track=<id>` param, fetch that shared track
 * from the server, persist it locally with a `shared_<id>` name, and
 * return that name. Returns null if no param, the id is malformed, or
 * the fetch fails.
 */
export async function bootstrapSharedTrackFromUrl(): Promise<string | null> {
    try {
        const params = new URLSearchParams(window.location.search);
        const serverId = params.get('track');
        if (!serverId || !isSharedTrackId(serverId)) {
            return null;
        }
        const localName = localIdForShared(serverId);

        if (Serializer.loadFromLocalStorage(localName)) {
            TrackData.refreshCustomTracks();
            return localName;
        }

        const bundle = await fetchSharedTrack(serverId);
        if (!bundle) {
            console.warn(`Shared track "${serverId}" could not be fetched; falling back to default.`);
            return null;
        }

        const localBundle = { ...bundle, id: localName, updatedAt: Date.now() };
        Serializer.saveToLocalStorage(localBundle);
        TrackData.refreshCustomTracks();
        return localName;
    } catch (err) {
        console.error('Shared-track bootstrap failed', err);
        return null;
    }
}

/**
 * P094 — ensure a foreign trackId is loadable locally. Built-ins are
 * always available. localStorage hits return true. Otherwise, if the
 * id looks shared, fetch from /tracks/:id, save under `shared_<id>`,
 * and return true. Returns false when no path can provide the bundle.
 */
export async function ensureTrackAvailableLocally(trackId: string): Promise<boolean> {
    if (!trackId) return false;
    if (TrackData.tracks.some((t: { name: string }) => t.name === trackId)) return true;
    if (Serializer.loadFromLocalStorage(trackId)) return true;
    if (trackId.startsWith('shared_')) {
        const serverId = trackId.slice('shared_'.length);
        const bundle = await fetchSharedTrack(serverId);
        if (!bundle) return false;
        const localBundle = { ...bundle, id: trackId, updatedAt: Date.now() };
        // A full or unreadable browser store means the track is NOT available.
        if (!Serializer.saveToLocalStorage(localBundle)) return false;
        TrackData.refreshCustomTracks();
        return true;
    }
    return false;
}
