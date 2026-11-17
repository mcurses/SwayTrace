import Player, { TrailStamp } from "../components/Player/Player";
import Car from "../components/Car/Car";
import Score from "../components/Score/Score";
import { Snapshot } from "../net/SnapshotBuffer";
import Interpolator from "../net/Interpolator";
import { LapCounter } from "../race/LapCounter";
import Track from "../components/Playfield/Track";
import CarData from "../components/Car/CarData";
import Session from "../components/Session/Session";
import { BestLapEntry, SessionClient, SessionSnapshot } from "../net/SessionClient";
import { DelayStats, DelayStatsSnapshot } from "../net/NetDiag";

const MIGRATION_FLAG_KEY = 'swaytrace.migrated.bestLap';
// P130 — separate one-shot flag so the legacy-key PRUNE runs once even
// for users who already migrated under the old (upload-only) code.
const LEGACY_CLEAN_FLAG_KEY = 'swaytrace.cleaned.legacyBestLaps';
const STALE_REMOTE_MS = 3000;

export interface LapTimingResult {
    crossedStart: boolean;
    crossedId: number | null;
    lapCompleted: boolean;
    lastLapMs: number | null;
    bestLapMs: number | null;
    activated: Set<number>;
    direction: -1 | 0 | 1;
    prevBestLapMs: number | null;
}

export interface ScoreData {
    name: string;
    best: number;
    current: number;
    multiplier: number;
}

export class PlayerManager {
    private players: { [key: string]: Player } = {};
    private localPlayer: Player | null = null;
    private lapCounter: LapCounter | null = null;
    private currentLapTrace: Array<{x: number, y: number}> = [];

    // E29.6 — last meta payload received per remote id; probe helper.
    private lastRemoteMeta: Map<string, any> = new Map();
    // E31.6 — last `Date.now()` we received any snapshot for a remote
    // id. When the server stops forwarding their messages (they left
    // our room, or are on a different track), their entry would
    // otherwise live forever. Drop after STALE_REMOTE_MS of silence.
    private lastSeenMs: Map<string, number> = new Map();
    // P095 — diagnostic counters so we can tell from the browser
    // console how many snapshots are arriving vs being dropped by
    // the trackId filter. Reset on track-change (since the relevant
    // trackId pair changes).
    private statsAccepted = 0;
    private statsDroppedTrackMismatch = 0;
    private lastDroppedSample: { remoteTrack: string; myTrack: string; remoteId: string; ts: number } | null = null;
    getLastRemoteMeta(): Record<string, any> {
        const out: Record<string, any> = {};
        for (const [k, v] of this.lastRemoteMeta) out[k] = v;
        return out;
    }
    // E52.1 — perceived remote-render delay (serverNow - sampledTimeMs),
    // recorded per remote per frame in interpolateRemotes.
    private remoteDelayStats = new DelayStats();
    getRemoteDelayStats(): DelayStatsSnapshot {
        return this.remoteDelayStats.snapshot();
    }
    // E52.4 — teleport detector: largest per-frame positional jump of
    // any interpolated remote since the last reset. Probe 34 asserts
    // it stays sane under simulated jitter.
    private maxRemoteJump = 0;
    private lastInterpPos: Map<string, { x: number; y: number }> = new Map();
    getMaxRemoteJump(): number {
        return this.maxRemoteJump;
    }
    resetMaxRemoteJump(): void {
        this.maxRemoteJump = 0;
        this.lastInterpPos.clear();
    }
    /** P095 — multiplayer drop diagnostics. */
    getNetStats(): { accepted: number; droppedTrackMismatch: number; lastDroppedSample: any } {
        return {
            accepted: this.statsAccepted,
            droppedTrackMismatch: this.statsDroppedTrackMismatch,
            lastDroppedSample: this.lastDroppedSample,
        };
    }

    // E28.4 — server-backed best-lap cache. Keys are trackId/trackName
    // (the same string the runtime passes to getBestFor today). Seeded
    // from the bootstrap snapshot; updated locally + POSTed on every
    // new best lap.
    private bestLapCache: Map<string, BestLapEntry> = new Map();
    private sessionClient: SessionClient | null = null;

    getPlayers(): { [key: string]: Player } {
        return this.players;
    }

    getLocalPlayer(): Player | null {
        return this.localPlayer;
    }

    getLapCounter(): LapCounter | null {
        return this.lapCounter;
    }

    ensureLocalPlayer(session: Session, socketId: string, carTypeDefault: string, trackName: string): Player {
        if (!this.localPlayer) {
            const carTypeName = session.carType || carTypeDefault;
            const carType = carTypeName ? CarData.getByName(carTypeName) : CarData.types[0];
            
            this.localPlayer = new Player(
                socketId,
                session.playerName,
                new Car(500, 1900, 0, carType),
                new Score(),
                trackName
            );
            this.players[socketId] = this.localPlayer;
        }
        return this.localPlayer;
    }

    onNetworkSnapshot(
        id: string,
        snapshot: Snapshot | null,
        stamps: TrailStamp[],
        meta?: { trackId: string; carType: string; boosting: boolean; boostMsRemaining: number; roomId?: string },
    ): void {
        if (!snapshot) {
            this.removePlayer(id);
            return;
        }

        if (meta) this.lastRemoteMeta.set(id, meta);
        this.lastSeenMs.set(id, Date.now());

        // E29.1 — drop snapshots from players on a different track. The
        // local player's trackName is the source of truth; empty trackId
        // from the remote (older clients pre-E29) is treated as "match
        // any" so mixed-version clients still see each other. Under the
        // P094 host-authority design the trackId filter is correct as
        // stated: room membership forces all clients onto the host's
        // track, so a track mismatch genuinely means "we're not in the
        // same game" and the car shouldn't render.
        if (meta?.trackId && this.localPlayer) {
            const myTrack = (this.localPlayer as any).trackName ?? '';
            if (myTrack && meta.trackId !== myTrack) {
                this.statsDroppedTrackMismatch++;
                this.lastDroppedSample = {
                    remoteTrack: meta.trackId,
                    myTrack,
                    remoteId: id,
                    ts: Date.now(),
                };
                // P143 — the server echoes our own messages. One sent just
                // before a track switch still names the old track; removing
                // "that player" would remove the local player from the list
                // (its car and skid marks then stop being drawn). Drop the
                // stale echo, keep the player.
                if (id !== this.localPlayer.id) this.removePlayer(id);
                return;
            }
        }
        this.statsAccepted++;

        // E29.2 — pick the car type from the wire. Fallback to default
        // when the remote didn't include carType (older client / blank).
        const carType = (meta?.carType && CarData.getByName(meta.carType)) || CarData.types[0] || null;

        if (this.players[id]) {
            this.players[id].addSnapshot(snapshot);
            this.players[id].addTrailStamps(stamps);
            // Live car-type swap (e.g., remote opened the inspector and
            // changed sprite) — pointer reassignment is cheap.
            if (carType && this.players[id].car.carType !== carType) {
                this.players[id].car.carType = carType;
            }
            // E29.4 — surface boost flag on the remote Player so the
            // renderer can light exhaust particles for the duration.
            // Stash an absolute expiry so the flash decays smoothly
            // between snapshots (~50 ms cadence vs 800 ms flash).
            if (meta) {
                (this.players[id] as any).remoteBoosting = meta.boosting;
                (this.players[id] as any).remoteBoostUntilMs = meta.boosting
                    ? Date.now() + meta.boostMsRemaining
                    : 0;
            }
        } else {
            const newPlayer = new Player(id, snapshot.name, new Car(0, 0, 0, carType), new Score());
            newPlayer.addSnapshot(snapshot);
            newPlayer.addTrailStamps(stamps);
            if (meta) {
                (newPlayer as any).remoteBoosting = meta.boosting;
                (newPlayer as any).remoteBoostUntilMs = meta.boosting
                    ? Date.now() + meta.boostMsRemaining
                    : 0;
            }
            this.players[id] = newPlayer;
        }
    }

    removePlayer(id: string): void {
        delete this.players[id];
        this.lastSeenMs.delete(id);
        this.lastRemoteMeta.delete(id);
        this.lastInterpPos.delete(id);
    }

    interpolateRemotes(renderTimeMs: number, pruneBeforeMs: number, localPlayerId: string, serverNowMs?: number): void {
        // E31.6 — drop remotes who haven't sent a snapshot in
        // STALE_REMOTE_MS. Happens when the server's roomId filter
        // stops forwarding their traffic (they left our room, or are on
        // a different track). Without this their entry lives forever
        // because removePlayer is only called on null snapshot — which
        // never arrives once the filter activates.
        const nowMs = Date.now();
        for (const id of Object.keys(this.players)) {
            if (id === localPlayerId) continue;
            const lastSeen = this.lastSeenMs.get(id);
            if (lastSeen !== undefined && nowMs - lastSeen > STALE_REMOTE_MS) {
                this.removePlayer(id);
            }
        }

        for (let id in this.players) {
            const player = this.players[id];
            if (id !== localPlayerId) {
                // Remote player - use interpolation
                const { before, after } = player.snapshotBuffer.getBracketing(renderTimeMs);
                const interpolated = Interpolator.sample(before, after, renderTimeMs);

                if (interpolated) {
                    // E52.4 — teleport detector (per-frame jump).
                    const prev = this.lastInterpPos.get(id);
                    if (prev) {
                        const jump = Math.hypot(interpolated.x - prev.x, interpolated.y - prev.y);
                        if (jump > this.maxRemoteJump) this.maxRemoteJump = jump;
                    }
                    this.lastInterpPos.set(id, { x: interpolated.x, y: interpolated.y });

                    player.car.position.x = interpolated.x;
                    player.car.position.y = interpolated.y;
                    player.car.angle = interpolated.angle;
                    if (before) {
                        player.car.isDrifting = before.drifting;
                    }
                    player.lastRemoteSampleMs = interpolated.sampledTimeMs;
                    // E52.1 — how far in the past is what we just rendered?
                    if (serverNowMs !== undefined) {
                        this.remoteDelayStats.record(serverNowMs - interpolated.sampledTimeMs);
                    }
                } else {
                    player.lastRemoteSampleMs = null;
                }

                // Prune old snapshots
                player.snapshotBuffer.pruneOld(pruneBeforeMs);
            }
        }
    }

    onTrackChanged(track: Track, options?: { minLapMs?: number; requireAllCheckpoints?: boolean; trackName?: string }): void {
        // E29.1 — keep localPlayer.trackName in sync so the remote-filter
        // in onNetworkSnapshot picks the right comparison key after a
        // mid-session track switch. Track.name is undefined for the
        // single-instance pattern Game uses (one Track gets mutated on
        // every loadTrack), so callers can pass an explicit trackName.
        if (this.localPlayer) {
            this.localPlayer.trackName = options?.trackName || track.name || this.localPlayer.trackName || '';
        }

        if (track.checkpoints.length > 0) {
            this.lapCounter = new LapCounter(track.checkpoints, {
                minLapMs: options?.minLapMs ?? 10000,
                requireAllCheckpoints: options?.requireAllCheckpoints ?? true
            });

            // Set best lap from storage if available
            if (this.localPlayer) {
                // Track.name is only set in the Track constructor and goes stale on
                // every later loadTrack (one Track instance is reused), so the
                // explicit trackName wins; otherwise the HUD best and the delta
                // popups showed the FIRST track's best lap after a switch.
                const bestKey = options?.trackName || track.name || 'unknown';
                const bestMs = this.loadBestMs(bestKey, this.localPlayer.id);
                if (bestMs !== null) {
                    this.lapCounter.setBestLap(bestMs);
                }
            }
        } else {
            this.lapCounter = null;
        }

        // Reset lap trace for new track
        this.currentLapTrace = [];
    }

    updateScoresForUI(): ScoreData[] {
        const scores: ScoreData[] = [];
        for (const player of Object.values(this.players)) {
            scores.push({
                name: player.name,
                best: player.score.highScore,
                current: player.score.driftScore,
                multiplier: player.score.multiplier
            });
        }
        return scores.sort((a, b) => b.best - a.best);
    }

    updateLapTiming(
        prevPos: { x: number; y: number },
        curPos: { x: number; y: number },
        nowMs: number,
        trackName?: string
    ): LapTimingResult | null {
        if (!this.lapCounter || !this.localPlayer) {
            return null;
        }

        // Capture previous best before updating
        const prevBest = this.localPlayer?.lapBestMs ?? null;

        // Track lap trace if a lap is armed
        const lapState = this.lapCounter.getState();
        if (lapState.currentLapStartMs !== null) {
            this.currentLapTrace.push({ x: curPos.x, y: curPos.y });
        }

        const lapRes = this.lapCounter.update(prevPos, curPos, nowMs);
        
        // Handle lap completion and best lap persistence
        if (lapRes.crossedStart) {
            if (lapRes.lapCompleted && lapRes.lastLapMs !== null && trackName) {
                const ms = lapRes.lastLapMs;
                const prevBestMs = this.loadBestMs(trackName, this.localPlayer.id);
                
                if (prevBestMs === null || ms < prevBestMs) {
                    // The ghost path must be the lap that just finished. (It used to
                    // prefer the PREVIOUS lap's trace, so from lap 2 on a new best
                    // stored last lap's line under this lap's time.)
                    const downsampledPath = this.downsample(this.currentLapTrace);
                    this.saveBest(trackName, this.localPlayer.id, ms, downsampledPath);
                    
                    // Update lap counter with new best
                    this.lapCounter.setBestLap(ms);
                }
            }
            
            // Reset trace for new lap
            this.currentLapTrace = [];
        }
        
        this.localPlayer.onLapUpdate(lapRes, trackName);
        
        return {
            ...lapRes,
            prevBestLapMs: prevBest
        };
    }

    resetLapCounter(): void {
        if (this.lapCounter) {
            this.lapCounter.resetOnTrackChange();
        }
    }

    setPlayerName(name: string): void {
        if (this.localPlayer) {
            const trimmed = name.slice(0, 8);
            this.localPlayer.name = trimmed;
        }
    }

    setCarType(carTypeName: string): void {
        if (this.localPlayer) {
            this.localPlayer.car.carType = CarData.getByName(carTypeName);
        }
    }

    setTrackScore(score: Score): void {
        if (this.localPlayer && score) {
            this.localPlayer.score = score;
        }
    }

    /**
     * E28.4 — install the session client and pre-warm the cache from
     * the bootstrap snapshot. Called once during Game.setup before any
     * gameplay starts so getBestFor / getBestPathFor return the
     * persisted values for the very first frame.
     *
     * Also kicks the one-shot migration: if the snapshot has no best
     * laps yet AND localStorage still has the legacy entries AND we
     * haven't migrated before, upload everything we find then set the
     * migration flag.
     */
    attachSessionClient(client: SessionClient, snapshot: SessionSnapshot | null): void {
        this.sessionClient = client;
        this.bestLapCache.clear();
        if (snapshot) {
            for (const lap of snapshot.bestLaps) {
                this.bestLapCache.set(lap.trackId, lap);
            }
        }
        this.maybeMigrateLegacyBestLaps();
    }

    getBestFor(trackName: string, playerId: string): number | null {
        return this.loadBestMs(trackName, playerId);
    }

    getBestPathFor(trackName: string, playerId: string): Array<[number, number]> | null {
        const cached = this.bestLapCache.get(trackName);
        return cached ? cached.pathDownsampled : null;
    }

    private loadBestMs(trackName: string, _playerId: string): number | null {
        const cached = this.bestLapCache.get(trackName);
        return cached ? cached.bestMs : null;
    }

    private saveBest(trackName: string, _playerId: string, ms: number, pathPoints: Array<[number, number]>): Promise<void> {
        const existing = this.bestLapCache.get(trackName);
        const entry: BestLapEntry = {
            trackId: trackName,
            bestMs: ms,
            pathDownsampled: pathPoints,
            ghostFrames: existing?.ghostFrames ?? [],
            updatedAt: Date.now(),
        };
        this.bestLapCache.set(trackName, entry);
        if (!this.sessionClient) return Promise.resolve();
        return this.sessionClient.saveBestLap({
            trackId: trackName,
            bestMs: ms,
            pathDownsampled: pathPoints,
            ghostFrames: entry.ghostFrames,
            // E55.2 — record the car so public leaderboards can filter;
            // the private ghost / best-lap CACHE stays track-scoped.
            carType: this.localPlayer?.car?.carType?.name ?? undefined,
        }).then(() => undefined).catch((err) => {
            console.warn('saveBest server POST failed', err);
        });
    }

    /**
     * One-shot localStorage → server upload for the legacy
     * `bestLap_ms__*` / `bestLap_path__*` entries, followed by a prune
     * of ALL legacy best-lap keys.
     *
     * P130 — the original migration uploaded the entries but never
     * deleted them, so a downsampled ghost path (~30-50 KB) per track ×
     * player-session accumulated unbounded in localStorage — measured at
     * ~4.3 MB (130 entries) of a 4.99 MB quota on one user, the #1
     * consumer and the cause of "browser storage is full" on track save.
     * The keys are pure legacy data: nothing in the current (server-
     * backed) code writes or reads them outside this migration.
     *
     * Behaviour:
     * - First genuine migration (no flag, server returned no laps):
     *   upload every legacy entry, exactly as before.
     * - Then ALWAYS prune the legacy keys. The prune also runs for users
     *   who migrated under the old code (flag already set) — gated by a
     *   separate one-shot `LEGACY_CLEAN_FLAG_KEY` so they reclaim the
     *   space too. No re-upload in that case: the server is already
     *   authoritative (the prior session uploaded them).
     */
    private maybeMigrateLegacyBestLaps(): void {
        if (!this.sessionClient) return;
        let storage: Storage;
        try {
            if (typeof window === 'undefined' || !window.localStorage) return;
            storage = window.localStorage;
        } catch {
            return;
        }
        // One-shot: once cleaned, there's nothing left to do.
        if (storage.getItem(LEGACY_CLEAN_FLAG_KEY)) return;

        const alreadyMigrated = !!storage.getItem(MIGRATION_FLAG_KEY);
        const serverHadLaps = this.bestLapCache.size > 0;

        // Upload only on a genuine first migration — preserves the old
        // guard (don't re-upload stale local data over good server laps).
        if (!alreadyMigrated && !serverHadLaps) {
            const msPrefix = 'bestLap_ms__';
            const pathPrefix = 'bestLap_path__';
            for (let i = 0; i < storage.length; i++) {
                const key = storage.key(i);
                if (!key || !key.startsWith(msPrefix)) continue;
                const rest = key.slice(msPrefix.length);
                const sepIdx = rest.lastIndexOf('__');
                if (sepIdx < 0) continue;
                const trackName = rest.slice(0, sepIdx);
                const ms = parseInt(storage.getItem(key) ?? '', 10);
                if (!Number.isFinite(ms) || ms <= 0) continue;
                const pathRaw = storage.getItem(`${pathPrefix}${rest}`);
                let path: Array<[number, number]> = [];
                try { if (pathRaw) path = JSON.parse(pathRaw); } catch { /* ignore */ }
                const entry: BestLapEntry = {
                    trackId: trackName,
                    bestMs: ms,
                    pathDownsampled: path,
                    ghostFrames: [],
                    updatedAt: Date.now(),
                };
                this.bestLapCache.set(trackName, entry);
                this.sessionClient.saveBestLap({
                    trackId: trackName,
                    bestMs: ms,
                    pathDownsampled: path,
                    ghostFrames: [],
                }).catch((err) => console.warn('legacy best-lap migration POST failed', err));
            }
        }

        this.pruneLegacyBestLapKeys(storage);
        storage.setItem(MIGRATION_FLAG_KEY, '1');
        storage.setItem(LEGACY_CLEAN_FLAG_KEY, '1');
    }

    /**
     * P130 — remove every legacy best-lap localStorage key
     * (`bestLap_ms__*`, `bestLap_path__*`, and the older `lap_best_*`
     * which nothing references anymore). Collect-then-delete so we don't
     * mutate the store while indexing it by `key(i)`. Returns the count
     * removed (for tests / diagnostics).
     */
    private pruneLegacyBestLapKeys(storage: Storage): number {
        const doomed: string[] = [];
        for (let i = 0; i < storage.length; i++) {
            const key = storage.key(i);
            if (!key) continue;
            if (key.startsWith('bestLap_ms__')
                || key.startsWith('bestLap_path__')
                || key.startsWith('lap_best_')) {
                doomed.push(key);
            }
        }
        for (const key of doomed) storage.removeItem(key);
        return doomed.length;
    }

    private downsample(points: Array<{x: number, y: number}>): Array<[number, number]> {
        if (points.length === 0) return [];
        
        if (points.length <= 800) {
            // Keep all points, convert format
            const result = points.map(p => [p.x, p.y] as [number, number]);
            
            // Ensure closed loop
            const first = result[0];
            const last = result[result.length - 1];
            const distance = Math.sqrt(Math.pow(last[0] - first[0], 2) + Math.pow(last[1] - first[1], 2));
            if (distance > 10) { // epsilon
                result.push([first[0], first[1]]);
            }
            
            return result;
        }
        
        // Uniform downsampling
        const step = Math.floor(points.length / 800);
        const result: Array<[number, number]> = [];
        
        for (let i = 0; i < points.length; i += step) {
            const p = points[i];
            result.push([p.x, p.y]);
        }
        
        // Ensure closed loop
        if (result.length > 0) {
            const first = result[0];
            const last = result[result.length - 1];
            const distance = Math.sqrt(Math.pow(last[0] - first[0], 2) + Math.pow(last[1] - first[1], 2));
            if (distance > 10) { // epsilon
                result.push([first[0], first[1]]);
            }
        }
        
        return result;
    }
}
