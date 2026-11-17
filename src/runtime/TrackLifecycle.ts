/**
 * E36.5 — track-load + per-frame compositing pipeline — extracted from
 * Game.ts as a buddy class with a back-reference. The methods are
 * tightly coupled to Game state (track, mapSize, trackCanvas,
 * playerManager, miniMap, worldRenderer, …); moving them whole keeps
 * cohesion and shaves ~400 LOC off the orchestrator without rewriting
 * any per-method behaviour.
 *
 * Methods MOVE here verbatim from Game.ts. Behaviour is unchanged —
 * the only delta is `this.field` becomes `this.game.field`.
 */
import type Game from '../Game';
import { Dimensions } from '../utils/Utils';
import Background from '../components/Playfield/Background';
import BackgroundData from '../components/Playfield/BackgroundData';
import TrackData from '../components/Playfield/TrackData';
import { Serializer } from '../editor/Serializer';
import { EditorPath } from '../editor/EditorPath';
import { Integrations } from '../editor/Integrations';
import { TestDriveCopy } from '../editor/testDriveCopy';
import { finishSpawnFromLine } from '../editor/finishSpawn';
import { chunkByLayer, generateCheckpointsFromCenterline } from '../editor/LayerChunker';
import type { LayerTransition, TrackBundle, TrackRegion } from '../editor/EditorState';
import { EDITOR_TO_WORLD_SCALE } from '../config/Scale';
import { COLLECTIBLES_ENABLED } from '../collectibles/config';
import {
    loadDecorationsForTrack,
    loadDeepBackgroundForTrack,
    loadBackgroundLayersForTrack,
} from './trackBundleHelpers';
import { applySpawnTo, startLineSpawn } from './SessionPoseManager';
import { liveDebug } from '../debug/LiveDebugStream';
import { collectCanvasMemory } from '../debug/collectCanvasMemory';
import { computeLayerCanvasRect } from './layerCanvasRect';
import type { LayerSurface } from '../render/types';

// Game's fields are mostly private; the typed back-ref would either
// require widening visibility everywhere or duplicating ~30 interface
// declarations. This is a pure code-move (E36.5), so we cast through
// `any` once and keep behaviour identical. The lifecycle methods'
// own parameters / return types remain typed.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type G = any;

export class TrackLifecycle {
    /** Bumped on every loadTrack so async follow-ups of an older load can tell they are stale. */
    private loadGeneration = 0;
    /** Layer of the road at the start line of the loaded track (0 for single-layer tracks). */
    private startLayer = 0;

    constructor(private game: Game) {}

    getStartLayer(): number {
        return this.startLayer;
    }

    /**
     * The one place where per-track leftovers are dropped after a track is
     * loaded: skid trails, particles, and the car's pose. Before this
     * existed, trails survived a switch between tracks of the same map
     * size, and only multi-layer custom tracks moved the car, so on every
     * other track the car stayed where it was on the previous one (often
     * outside the new walls) with its old layer and jump height.
     */
    resetPerTrackState(name: string): void {
        this.g.trailsByLayer.clear();
        this.g.trailsOverdrawCounter = 0;
        this.g.particleSystem?.clear();

        const startSpawn = startLineSpawn(this.g.track?.checkpoints);
        if (!startSpawn) {
            this.g.pendingSpawn = null;
            return;
        }
        const restored = this.g.pose?.poseForLoadedTrack(name) ?? null;
        const spawn = restored ?? { ...startSpawn, layer: this.startLayer };
        // pendingSpawn covers the first load, when the local player does
        // not exist yet (it is created once the socket id is known).
        this.g.pendingSpawn = spawn;
        const lp = this.g.playerManager.getLocalPlayer() as import('../components/Player/Player').default | null;
        if (lp) applySpawnTo(lp, spawn);
    }

    private get g(): G {
        return this.game as unknown as G;
    }

    /**
     * E63.6 — Test: drive the editor's track as it is, without storing it.
     * The bundle becomes the in-memory test copy the play-side lookups read
     * first; ModeCoordinator ends it through leaveEditor.
     */
    startTestDrive(payload: {
        bundle: TrackBundle;
        scaledMapSize: Dimensions;
        finishSpawn: { x: number; y: number; angle: number } | null;
    }): void {
        const { bundle, scaledMapSize, finishSpawn } = payload;
        TestDriveCopy.set(bundle);
        TrackData.refreshCustomTracks();

        this.applyMapSize(scaledMapSize);
        this.g.state.updateTrack(bundle.id);
        this.loadTrack(bundle.id, { skipStateUpdate: true });
        this.placeLocalCar(finishSpawn);
        this.g.playerManager.resetLapCounter();
    }

    /**
     * E63.6 — the play side of leaving the editor. Writes nothing: a save
     * (when chosen) already happened in the editor. Drops the test copy when
     * a test drive ran, then drives `trackId` from storage when `reload`.
     */
    leaveEditor(payload: { trackId: string; reload: boolean; endTestDrive: boolean }): void {
        if (payload.endTestDrive) TestDriveCopy.clear();
        if (!payload.reload) {
            if (payload.endTestDrive) TrackData.refreshCustomTracks();
            return;
        }
        // A save may have added a track; a test drive may have added its copy.
        TrackData.refreshCustomTracks();
        this.loadTrack(payload.trackId);
        const stored = Integrations.isCustomTrack(payload.trackId)
            ? Integrations.getCustomTrackBundle(payload.trackId)
            : null;
        this.placeLocalCar(finishSpawnFromLine(stored?.finishLine, EDITOR_TO_WORLD_SCALE));
        this.g.playerManager.resetLapCounter();
    }

    private placeLocalCar(spawn: { x: number; y: number; angle: number } | null): void {
        const localPlayer = this.g.playerManager.getLocalPlayer() as { car: { position: { x: number; y: number }; angle: number } } | null;
        if (spawn && localPlayer) {
            localPlayer.car.position.x = spawn.x;
            localPlayer.car.position.y = spawn.y;
            localPlayer.car.angle = spawn.angle;
        }
    }

    /**
     * Does a room this player hosts follow a load of `name`? Not while it is
     * the editor's unsaved test copy: the others could not load it, and the
     * host only meant to try it (E63.6).
     */
    roomShouldFollow(name: string): boolean {
        return TestDriveCopy.forId(name) === null;
    }

    applyMapSize(size: Dimensions): void {
        if (size.width === this.g.mapSize.width && size.height === this.g.mapSize.height) return;

        this.g.mapSize = { ...size };
        // P080 — Track held a stale mapSize from construction time, which
        // broke the lighting bake's worldRect. Propagate explicitly.
        this.g.track?.setMapSize(this.g.mapSize);
        this.g.playModeController?.applyMapSize(this.g.mapSize, this.g.trackCanvas, this.g.miniMapCanvas);

        this.g.trackCtx = this.g.trackCanvas.getContext('2d')!;
        this.g.trackCtx.globalAlpha = 1;

        // E13.2 — clear all per-layer trails canvases; the new map size
        // means previously-tiled trails would be misaligned. Lazy
        // recreation happens at first emission per layer.
        this.g.trailsByLayer.clear();

        if (this.g.session) {
            const backgroundData = new BackgroundData();
            backgroundData.getLayers('jungle').then((layers) => {
                this.g.background = new Background({ mapSize: this.g.mapSize, layers });
                this.g.worldRenderer?.setBackground(this.g.background);
            });
        }
    }

    private surfaceBuilds = 0;

    loadTrack(name: string, options: { skipStateUpdate?: boolean } = {}): void {
        const generation = ++this.loadGeneration;
        let surfacesBuilt = false;
        try {
            if (!options.skipStateUpdate) {
                this.g.state.updateTrack(name);
            }
            // P094 — host authority: pushing the new trackId to the room
            // so joiners follow. Local-only `custom_*` get published first.
            if (this.g.roomController?.isHost && this.g.roomController.currentRoomId !== this.g.sessionClient.getSessionId()
                && this.roomShouldFollow(name)) {
                void (async () => {
                    try {
                        const publishable = await this.publishCurrentTrackIfLocal();
                        // A newer loadTrack ran while we were publishing: its own
                        // follow-up owns the room's track now.
                        if (generation !== this.loadGeneration) return;
                        if (publishable && publishable !== name) {
                            this.loadTrack(publishable);
                            return;
                        }
                        await this.g.roomController?.setTrack(publishable || name);
                    } catch (err) {
                        console.warn('[host] failed to propagate track to room', err);
                    }
                })();
            }

            const trackData = TrackData.getByName(name);
            this.applyMapSize(trackData.mapSize || this.g.mapSize);

            this.g.playModeController?.applyTrack(name, this.g.trackCtx);

            if (this.g.miniMap) {
                this.g.playModeController?.setMiniMap(this.g.miniMap, this.g.miniMapCtx);
                this.g.worldRenderer?.setMiniMap(this.g.miniMap);
            }

            this.g.playerManager.onTrackChanged(this.g.track, {
                minLapMs: 10000,
                requireAllCheckpoints: true,
                trackName: name,
            });

            this.g.decorations = loadDecorationsForTrack(name);
            this.startLayer = 0;
            this.applyExtraRegions(name);
            this.resetPerTrackState(name);
            // E21.2 — seed the collectible list once the centerline is available.
            if (COLLECTIBLES_ENABLED) {
                this.g.collectibleController.setCenterline(this.g.track.getCenterlineForSpawn());
            }
            this.applyLayerTransitions(name);
            // E62.4 — the one place a load builds the road surfaces. Both
            // apply steps above used to build them too, so every load made
            // them twice and kept both sets alive until the collector ran.
            this.rerenderTrack();
            surfacesBuilt = true;
            // P117 — repaint minimap AFTER applyLayerTransitions runs so
            // setRampPolygons has populated the ramp list. Pre-fix the
            // minimap painted chunks only and read zero ramp polygons,
            // leaving a visible gap at every layer transition.
            if (this.g.miniMap && this.g.miniMapCtx) {
                this.g.miniMap.initBackground(this.g.miniMapCtx);
            }
            // P104 — bake AFTER applyLayerTransitions so setRampPolygons has
            // already run; otherwise the bake sees zero ramp polygons and
            // skips the rampLitCanvas pass entirely (visible bug: reload a
            // ramp track and the warp surface is unlit until manual rebake).
            this.g.track.setLightingTrackName(this.g.session.trackName || 'unknown');
            // P120 — bake stays on for everyone. It's a one-time cost
            // at track load; mobile-perf=low only suppresses per-frame
            // allocations (sparks, smoke) where the steady-state hit
            // matters. Tracks need the bake or the night lamp halos
            // (which mobile keeps) won't render.
            const lightBakeMs = this.g.track.bakeLighting(true);
            if (lightBakeMs > 0) {
                console.log(`[lighting] baked in ${lightBakeMs.toFixed(1)}ms`);
            }
            const lightingReport = this.g.track.getLightingBakeReport();
            if (lightingReport.failure) {
                // Once per load, not a hot path: the track shows without lamp light.
                console.warn(`[lighting] bake failed (${lightingReport.failure}); the track is shown without lamp light`);
            }
            this.g.deepBackgroundConfig = loadDeepBackgroundForTrack(name);
            this.g.dayCycle.setLight(this.g.dayCycle.loadLightForTrack(name));
            this.g.currentBackgroundLayers = loadBackgroundLayersForTrack(name);
            // S43.1 — one canvas-memory snapshot per track load under
            // debug=1. Track loads are where the big allocations happen
            // (layer canvases, lighting bake); per-frame would be noise.
            if (liveDebug.enabled()) {
                liveDebug.emit({
                    t: performance.now(),
                    kind: 'canvasMemory',
                    track: name,
                    ...collectCanvasMemory(this.g),
                    lightingBake: lightingReport,
                });
            }
        } catch (error) {
            console.error('Failed to load track:', name, error);
            // A load that failed half way must not keep showing the previous
            // track's road: build from whatever geometry was applied.
            if (!surfacesBuilt) {
                try { this.rerenderTrack(); } catch (inner) { console.error('Failed to build road surfaces:', inner); }
            }
        }
    }

    applyLayerTransitions(name: string): void {
        if (!Integrations.isCustomTrack(name)) {
            this.g.layerTransitions.setTransitions([]);
            this.g.track.setRampPolygons([]);
            return;
        }
        const bundle = Integrations.getPlayableTrackBundle(name);
        if (!bundle) {
            this.g.layerTransitions.setTransitions([]);
            this.g.track.setRampPolygons([]);
            return;
        }
        const s = EDITOR_TO_WORLD_SCALE;
        const collected: LayerTransition[] = [];

        // E07.5: auto-derived seam transitions at every layer-change.
        const hasLayeredNodes = bundle.centerPath.some((n) => (n.layer ?? 0) !== 0);
        if (hasLayeredNodes && bundle.centerPath.length >= 2) {
            const path = new EditorPath();
            path.setNodes(bundle.centerPath);
            const samples = path.resampleWithParams(bundle.resampleN);
            const widthSeries = samples.map((_, i) => {
                const profileIdx = Math.min(bundle.widthProfile.length - 1, i);
                return bundle.widthProfile[profileIdx] ?? 1;
            });
            const { autoTransitions } = chunkByLayer({
                centerPath: bundle.centerPath,
                samples,
                defaultWidth: bundle.defaultWidth,
                widthProfile: widthSeries,
                seamOverrides: bundle.seamOverrides,
                nodeArcLengthFractions: path.getNodeArcLengthFractions(),
            });
            collected.push(...autoTransitions);
        }

        if (bundle.transitions) collected.push(...bundle.transitions);

        if (collected.length === 0) {
            this.g.layerTransitions.setTransitions([]);
            this.g.track.setRampPolygons([]);
            return;
        }

        const scaled: LayerTransition[] = collected.map((t) => ({
            ...t,
            polygon: t.polygon.map((p) => [p[0] * s, p[1] * s]),
            renderExtension: t.renderExtension !== undefined ? t.renderExtension * s : undefined,
        }));
        this.g.layerTransitions.setTransitions(scaled);
        this.g.track.setRampPolygons(
            scaled
                .filter((t) => t.fromLayer !== t.toLayer && t.polygon.length >= 4)
                .map((t) => ({
                    polygon: t.polygon,
                    fromLayer: t.fromLayer,
                    toLayer: t.toLayer,
                    renderExtension: t.renderExtension ?? 0,
                })),
        );
    }

    /** How often the road surfaces were built (diagnostics; one per track load). */
    getSurfaceBuildCount(): number { return this.surfaceBuilds; }

    /**
     * E62.4 — give the previous track's road surfaces back before the new
     * ones are made. Dropping the reference is not enough on a phone: the
     * pixels stay until the collector runs, and a load would hold two sets.
     * Emptying a canvas (width 0) frees its backing store at once. Nothing
     * can draw in between: the caller rebuilds in the same synchronous call.
     */
    releaseLayerSurfaces(): void {
        const old = this.g.trackLayerCanvases;
        if (!old) return;
        this.g.worldRenderer?.setLayerCanvases(null); // also drops the GPU copies
        this.g.trackLayerCanvases = null;
        for (const surface of old.values()) {
            surface.canvas.width = 0;
            surface.canvas.height = 0;
        }
    }

    rerenderTrack(): void {
        this.releaseLayerSurfaces();
        this.surfaceBuilds++;
        this.renderLayerCanvases();
        // S43.3 — the merged trackRef copy is retired (trackCanvas is a
        // 1×1 stub; see Game.setup). The per-layer canvases below are
        // the only composite source.
        this.g.trackCtx.clearRect(0, 0, this.g.trackCanvas.width, this.g.trackCanvas.height);
        this.g.worldRenderer?.setLayerCanvases(this.g.trackLayerCanvases);
    }

    renderLayerCanvases(): void {
        const layers = this.g.track.getRoadLayers();
        const map = new Map<number, LayerSurface>();
        for (const layer of layers) {
            // S43.3 — allocate at the layer's padded content AABB
            // (P127 cache) instead of the full map. A full-map canvas
            // at the default 5000×4000 is 80 MB; a bridge layer
            // covering 10% of the map drops to ~8 MB. Null AABB (no
            // chunk data) falls back to the full map.
            const rect = computeLayerCanvasRect(
                this.g.track.getLayerChunkAABB(layer),
                this.g.mapSize,
            );
            const c = document.createElement('canvas');
            c.width = rect.w;
            c.height = rect.h;
            const cx = c.getContext('2d');
            if (!cx) continue;
            cx.globalAlpha = 1;
            // drawLayer paints in world coords assuming the canvas
            // origin is the map origin — shift so content lands in the
            // smaller canvas at the right place.
            cx.setTransform(1, 0, 0, 1, -rect.x, -rect.y);
            this.g.track.drawLayer(cx, layer);
            cx.setTransform(1, 0, 0, 1, 0, 0);
            map.set(layer, { canvas: c, originX: rect.x, originY: rect.y });
        }
        this.g.trackLayerCanvases = map;
    }

    applyExtraRegions(name: string): void {
        if (!Integrations.isCustomTrack(name)) {
            this.g.track.setExtraRegions([]);
            this.g.track.setSuppressPrimary(false);
            this.g.track.setCenterlineAnnotations([], []);
            return;
        }
        const bundle = Integrations.getPlayableTrackBundle(name);
        if (!bundle) {
            this.g.track.setExtraRegions([]);
            this.g.track.setSuppressPrimary(false);
            this.g.track.setCenterlineAnnotations([], []);
            return;
        }

        const s = EDITOR_TO_WORLD_SCALE;
        const collected: TrackRegion[] = [];
        let suppressPrimary = false;

        // Fig-8 fix: chunker emits all-layer ribbons when any layered nodes exist.
        if (bundle.centerPath.length >= 2) {
            const path = new EditorPath();
            path.setNodes(bundle.centerPath);
            const samples = path.resampleWithParams(bundle.resampleN);
            const widthSeries = samples.map((_, i) => {
                const profileIdx = Math.min(bundle.widthProfile.length - 1, i);
                return bundle.widthProfile[profileIdx] ?? 1;
            });
            const { extraRegions, chunked, sampleAnnotations } = chunkByLayer({
                centerPath: bundle.centerPath,
                samples,
                defaultWidth: bundle.defaultWidth,
                widthProfile: widthSeries,
                seamOverrides: bundle.seamOverrides,
                nodeArcLengthFractions: path.getNodeArcLengthFractions(),
            });
            if (chunked) {
                collected.push(...extraRegions);
                suppressPrimary = true;
                const worldSamples = samples.map((sm) => ({ x: sm.x * s, y: sm.y * s }));
                this.g.track.setCenterlineAnnotations(worldSamples, sampleAnnotations);
                this.g.track.setCenterlineWidths((bundle.defaultWidth / 2) * s, widthSeries);
                const halfWidth = bundle.defaultWidth / 2;
                const stride = Math.max(1, Math.floor(samples.length / 16));
                const ckpts = generateCheckpointsFromCenterline(samples, halfWidth, widthSeries, stride)
                    .map((c) => ({
                        ...c,
                        a: { x: c.a.x * s, y: c.a.y * s },
                        b: { x: c.b.x * s, y: c.b.y * s },
                    }));
                this.g.track.setCheckpoints(ckpts);
                this.g.playerManager.onTrackChanged(this.g.track, {
                    minLapMs: 10000,
                    requireAllCheckpoints: true,
                    trackName: name,
                });

                // The car is placed by resetPerTrackState (called by loadTrack
                // right after this); it needs the road's layer at the start line.
                this.startLayer = sampleAnnotations[0]?.layer ?? 0;
            }
        }

        if (bundle.regions) collected.push(...bundle.regions);

        const scaled = collected.map((region) => ({
            layer: region.layer,
            boundaries: region.boundaries.map((ring) => ring.map((pt) => [pt[0] * s, pt[1] * s])),
            strokes: region.strokes?.map((line) => line.map((pt) => [pt[0] * s, pt[1] * s])),
            bridgeOver: region.bridgeOver ?? false,
        }));
        this.g.track.setExtraRegions(scaled);
        this.g.track.setSuppressPrimary(suppressPrimary);
        // E45.3 — kind-aware editor→world scaling: mountains scale their
        // baseRadius, sliced models scale their footprint `scale` (the
        // slice polygons stay in normalized local units).
        const terrain = (bundle.terrainFeatures ?? []).map((t) => t.kind === 'model'
            ? { ...t, x: t.x * s, y: t.y * s, scale: t.scale * s }
            : { ...t, x: t.x * s, y: t.y * s, baseRadius: t.baseRadius * s });
        this.g.track.setTerrainFeatures(terrain);

        // P104 — lighting bake moved to loadTrack (post-applyLayerTransitions)
        // so ramp polygons are installed before the rampLitCanvas pass runs.

    }

    /**
     * P094 — ensure the current track is fetchable by other players.
     */
    /**
     * E61.5 — the current track when it only exists in this browser, so
     * other players could only load it after it is shared publicly.
     */
    localTrackToPublish(): { name: string } | null {
        const current = this.g.session?.trackName ?? '';
        if (!current || !Integrations.isCustomTrack(current) || current.startsWith('shared_')) return null;
        // E63.6 — an unsaved test drive is never offered for sharing.
        if (TestDriveCopy.forId(current)) return null;
        const bundle = Integrations.getCustomTrackBundle(current);
        return bundle ? { name: bundle.name || current } : null;
    }

    /** E61.5 — set once the player agreed to share their tracks with a room they host. */
    private publishConsent = false;

    async publishCurrentTrackIfLocal(opts: { confirmed?: boolean } = {}): Promise<string> {
        const current = this.g.session?.trackName ?? '';
        if (!current) return current;
        if (!Integrations.isCustomTrack(current)) return current;
        if (current.startsWith('shared_')) return current;
        // E63.6 — the editor's unsaved test copy is never published; the
        // stored version is not what the host is driving either.
        if (TestDriveCopy.forId(current)) {
            this.g.eventBus.emit('mp:roomNotice', {
                text: 'The track you are test driving is not saved, so it is not shared and others in the room cannot load it',
            });
            return current;
        }

        const bundle = Integrations.getCustomTrackBundle(current);
        if (!bundle) return current;
        // E61.5 — sharing is public; it only happens after the player said
        // yes (the host dialog). A host who switches to an unshared track
        // mid-room is told why the others cannot load it.
        if (opts.confirmed) this.publishConsent = true;
        if (!this.publishConsent) {
            this.g.eventBus.emit('mp:roomNotice', {
                text: `"${bundle.name || current}" is not shared, so others in the room cannot load it`,
            });
            return current;
        }
        try {
            const { publishSharedTrack, localIdForShared } = await import('../net/TrackSharingClient');
            const result = await publishSharedTrack(bundle);
            if (!result || !result.id) {
                // E56.4 — publishing is account-gated now; a host who
                // isn't signed in should learn WHY joiners won't get
                // their custom track instead of failing silently.
                if (result?.reason) {
                    this.g.eventBus.emit('mp:roomNotice', { text: `track not shared: ${result.reason}` });
                }
                return current;
            }
            const sharedLocalId = localIdForShared(result.id);
            const sharedBundle = { ...bundle, id: sharedLocalId, updatedAt: Date.now() };
            Serializer.saveToLocalStorage(sharedBundle);
            TrackData.refreshCustomTracks();
            this.g.state.updateTrack(sharedLocalId);
            // P095 — keep localPlayer.trackName in sync so the host's own
            // filter doesn't drop joiners (whose outbound trackId is shared_*).
            const lp = this.g.playerManager.getLocalPlayer();
            if (lp) (lp as { trackName?: string }).trackName = sharedLocalId;
            return sharedLocalId;
        } catch (err) {
            console.warn('[publishCurrentTrackIfLocal] failed', err);
            return current;
        }
    }
}
