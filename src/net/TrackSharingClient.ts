import { TrackBundle } from "../editor/EditorState";

/**
 * Client for the server's /tracks REST endpoints (added in E05).
 * Returns null on any failure — callers decide whether to surface a
 * user-visible error or quietly fall back to a default.
 */

const SHARED_ID_PATTERN = /^[a-z0-9]{8,32}$/;
const SHARED_TRACK_PREFIX = "shared_";

export function isSharedTrackId(id: string): boolean {
    return SHARED_ID_PATTERN.test(id);
}

export function localIdForShared(serverId: string): string {
    return `${SHARED_TRACK_PREFIX}${serverId}`;
}

function resolveBaseUrl(): string {
    if (typeof location === "undefined") {
        return "http://localhost:3000";
    }
    switch (location.hostname) {
        case "localhost":
            return "http://localhost:3000";
        case "cars.puhoy.net":
            return "https://cars.puhoy.net";
        default:
            return `${location.protocol}//${location.host}`;
    }
}

export async function fetchSharedTrack(serverId: string): Promise<TrackBundle | null> {
    if (!isSharedTrackId(serverId)) {
        return null;
    }
    // 5s timeout — without this, an unreachable server hangs the entire
    // game bootstrap (URL has ?track=… ⇒ Game.setup awaits this fetch
    // before showing anything).
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
        const res = await fetch(`${resolveBaseUrl()}/tracks/${serverId}`, { signal: controller.signal });
        if (!res.ok) {
            return null;
        }
        const bundle = (await res.json()) as TrackBundle;
        return bundle;
    } catch (err) {
        console.error("Failed to fetch shared track", serverId, err);
        return null;
    } finally {
        clearTimeout(timer);
    }
}

export async function publishSharedTrack(bundle: TrackBundle): Promise<{ id: string; url: string } | null> {
    try {
        const res = await fetch(`${resolveBaseUrl()}/tracks`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(bundle),
        });
        if (!res.ok) {
            return null;
        }
        return await res.json();
    } catch (err) {
        console.error("Failed to publish track", err);
        return null;
    }
}

export interface SharedTrackListItem {
    id: string;
    name: string;
    createdAt: number;
}

export async function listSharedTracks(): Promise<SharedTrackListItem[]> {
    try {
        const res = await fetch(`${resolveBaseUrl()}/tracks`);
        if (!res.ok) {
            return [];
        }
        return (await res.json()) as SharedTrackListItem[];
    } catch (err) {
        console.error("Failed to list shared tracks", err);
        return [];
    }
}
