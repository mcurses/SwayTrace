import Game from "../Game";
import { BezierNode, TrackBundle } from "../editor/EditorState";
import { Serializer } from "../editor/Serializer";
import { Integrations } from "../editor/Integrations";
import TrackData from "../components/Playfield/TrackData";
import { chunkByLayer } from "../editor/LayerChunker";
import { EditorPath } from "../editor/EditorPath";
import { TrailStamp } from "../components/Player/Player";
import { collectCanvasMemory } from "../debug/collectCanvasMemory";

/**
 * Programmatic editor / runtime facade for agents and devtools-driven flows.
 * Exposes a thin layer over Game + EditorManager so a remote operator can
 * build, save, and inspect tracks without clicking through the UI.
 *
 * Installed by RuntimeShell on `window.__SWAYTRACE_AGENT__`.
 */
export class AgentFacade {
    constructor(private readonly game: Game) {}

    // ---------- mode ----------

    enterBuildMode(): void {
        this.game['modeCoordinator']?.enterBuildMode();
    }

    enterPlayMode(): void {
        this.game['modeCoordinator']?.enterPlayMode();
    }

    isInBuildMode(): boolean {
        return this.game['modeManager']?.isBuildMode() ?? false;
    }

    // ---------- centerline authoring ----------

    private editor() {
        return this.game['editorManager'];
    }

    private editorState() {
        return this.editor()?.getEditorState() ?? null;
    }

    clearCenterline(): void {
        const s = this.editorState();
        if (!s) return;
        s.centerPath = [];
        s.derived = {};
        s.markDirty();
    }

    addNode(input: { x: number; y: number; type?: 'corner' | 'smooth'; layer?: number; handleIn?: { x: number; y: number }; handleOut?: { x: number; y: number } }): string {
        const s = this.editorState();
        if (!s) throw new Error("editor state not available — call enterBuildMode() first");
        const id = 'a_' + Math.random().toString(36).slice(2, 10);
        const node: BezierNode = {
            id,
            x: input.x,
            y: input.y,
            type: input.type ?? 'smooth',
            layer: input.layer ?? 0,
            handleIn: input.handleIn,
            handleOut: input.handleOut,
        };
        s.addNode(node);
        return id;
    }

    setNodeLayer(nodeId: string, layer: number): void {
        this.editorState()?.setNodeLayer(nodeId, layer);
    }

    setNodesLayer(nodeIds: string[], layer: number): void {
        this.editorState()?.setNodesLayer(nodeIds, layer);
    }

    listNodes(): Array<{ id: string; x: number; y: number; layer: number; type: string }> {
        const s = this.editorState();
        if (!s) return [];
        return s.centerPath.map(n => ({ id: n.id, x: n.x, y: n.y, layer: n.layer ?? 0, type: n.type }));
    }

    setDefaultWidth(w: number): void {
        const s = this.editorState();
        if (!s) return;
        s.defaultWidth = w;
        s.markDirty();
    }

    setTrackName(name: string): void {
        this.editorState()?.setTrackName(name);
    }

    setFinishLine(a: { x: number; y: number }, b: { x: number; y: number }): void {
        this.editorState()?.setFinishLine({ a: { ...a }, b: { ...b } });
    }

    // ---------- bounds + diagnostics ----------

    previewExport() {
        return this.editor()?.previewExport() ?? null;
    }

    /** Run the LayerChunker against the current centerline and return what it'd emit. */
    chunkPreview() {
        const s = this.editorState();
        if (!s || s.centerPath.length < 2) return null;
        const path = new EditorPath();
        path.setNodes(s.centerPath);
        const samples = path.resampleWithParams(s.resampleN);
        const widthSeries = samples.map((_, i) => s.widthProfile[Math.min(s.widthProfile.length - 1, i)] ?? 1);
        return chunkByLayer({
            centerPath: s.centerPath,
            samples,
            defaultWidth: s.defaultWidth,
            widthProfile: widthSeries,
            seamOverrides: s.seamOverrides,
            nodeArcLengthFractions: path.getNodeArcLengthFractions(),
        });
    }

    // ---------- persistence ----------

    saveCurrent(name?: string): string | null {
        const ed = this.editor();
        const s = this.editorState();
        if (!ed || !s) return null;
        if (name) s.setTrackName(name);
        ed.saveCurrent();
        TrackData.refreshCustomTracks();
        return s.trackId;
    }

    /** Save current draft AND switch to play mode (mirrors the editor Play button). */
    saveAndPlay(name?: string): string | null {
        const id = this.saveCurrent(name);
        if (id) this.enterPlayMode();
        return id;
    }

    loadCustomBundle(bundle: TrackBundle): void {
        Serializer.saveToLocalStorage(bundle);
        TrackData.refreshCustomTracks();
        const ed = this.editor();
        if (ed && this.isInBuildMode()) {
            ed.loadCustomOrEmpty(bundle.id);
        }
    }

    getBundle(trackId: string): TrackBundle | null {
        return Integrations.getCustomTrackBundle(trackId);
    }

    listCustomBundles(): TrackBundle[] {
        return Serializer.loadAllFromLocalStorage();
    }

    deleteCustomBundle(trackId: string): void {
        Serializer.deleteFromLocalStorage(trackId);
        TrackData.refreshCustomTracks();
    }

    // ---------- testability hooks (visual-probe harness) ----------

    /**
     * Freeze / unfreeze the game loop so probes can read state without
     * frames racing against them. The internal physics + render passes
     * stop firing; manual `renderOnce()` is still available.
     */
    setPaused(paused: boolean): void {
        const loop = this.game['loop'];
        if (!loop) return;
        if (paused) loop.stop();
        else loop.start();
    }

    /** Force one render pass (useful while paused). Bypasses the loop. */
    renderOnce(): void {
        // call the private renderer
        this.game['renderFrame']?.();
    }

    /**
     * Override the snapshot/interpolation reset behavior so we can place
     * the local car at an arbitrary pose without it getting yanked back
     * to the server snapshot. Returns the previous value so the caller
     * can restore it.
     */
    suspendRemoteInterp(suspend: boolean): boolean {
        const pm = this.game['playerManager'];
        if (!pm) return false;
        const prev = !!pm['__visualProbeSuspended'];
        pm['__visualProbeSuspended'] = suspend;
        if (suspend) {
            // Save original interpolateRemotes; replace with no-op for local id.
            if (!pm['__origInterpolateRemotes']) {
                pm['__origInterpolateRemotes'] = pm.interpolateRemotes.bind(pm);
            }
            pm.interpolateRemotes = () => { /* no-op while suspended */ };
        } else if (pm['__origInterpolateRemotes']) {
            pm.interpolateRemotes = pm['__origInterpolateRemotes'];
        }
        return prev;
    }

    /** Teleport the local car. Pair with suspendRemoteInterp(true) for stability. */
    setLocalCarPose(x: number, y: number, layer: number = 0, angle: number = 0, vx: number = 0, vy: number = 0): void {
        const lp = this.game['playerManager']?.getLocalPlayer?.();
        if (!lp) return;
        lp.car.position.x = x;
        lp.car.position.y = y;
        lp.car.layer = layer;
        if (typeof lp.car['angle'] !== 'undefined') lp.car['angle'] = angle;
        lp.car.velocity.x = vx;
        lp.car.velocity.y = vy;
    }

    /** Force-center the camera on a world XY (otherwise it tracks the car). */
    setCameraTarget(x: number, y: number): void {
        const cam = this.game['camera'];
        if (!cam) return;
        // camera.position is the world->screen translation: world (x,y) ends up at screen center when
        // cam.position = -(x,y) + screen_center / scale. The runtime uses moveTowards each frame, so we
        // set both the position and the internal target (best-effort, defensive against API drift).
        const cs = this.game['canvasSize'];
        const ws = this.game['worldScale'] ?? 1;
        if (cs) {
            cam.position.x = -x + (cs.width / ws) / 2;
            cam.position.y = -y + (cs.height / ws) / 2;
        }
        if (cam['target']) { cam['target'].x = x; cam['target'].y = y; }
    }

    /**
     * Inject one or more trail stamps at exact positions / layers, bypassing
     * the emitter throttle / cohorting. Used by visual-probe to set up
     * known trail content.
     */
    pushTrailStamps(stamps: Partial<TrailStamp>[]): void {
        const lp = this.game['playerManager']?.getLocalPlayer?.();
        if (!lp) return;
        const now = performance.now();
        const full: TrailStamp[] = stamps.map((s, i) => ({
            x: s.x ?? 0, y: s.y ?? 0,
            angle: s.angle ?? 0, weight: s.weight ?? 40,
            h: s.h ?? 0, s: s.s ?? 1, b: s.b ?? 1,
            overscore: s.overscore ?? false,
            tMs: s.tMs ?? now + i,
            a: s.a ?? 0.7,
            layer: s.layer ?? 0,
        }));
        lp.addTrailStamps(full);
    }

    /**
     * Drive the local car along a sequence of world points, emitting one
     * stamp per step. Snapshot/interp is suspended for the duration so the
     * car stays where we put it. `forceRender` triggers a render after
     * each step so trails canvases get the stamps drained immediately.
     */
    simulateDrive(path: Array<{ x: number; y: number; layer?: number; stampColor?: { h: number; s: number; b: number; a?: number } }>, opts: { forceRender?: boolean } = {}): { stampsEmitted: number; renders: number } {
        const prev = this.suspendRemoteInterp(true);
        let stampsEmitted = 0, renders = 0;
        const now = performance.now();
        try {
            for (let i = 0; i < path.length; i++) {
                const p = path[i];
                const next = path[(i + 1) % path.length] ?? p;
                const layer = p.layer ?? 0;
                this.setLocalCarPose(p.x, p.y, layer, Math.atan2(next.y - p.y, next.x - p.x), next.x - p.x, next.y - p.y);
                const c = p.stampColor ?? { h: 60, s: 1, b: 1, a: 0.7 };
                this.pushTrailStamps([{
                    x: p.x, y: p.y, angle: 0, weight: 40,
                    h: c.h, s: c.s, b: c.b, a: c.a ?? 0.7,
                    overscore: true, tMs: now + i, layer,
                }]);
                stampsEmitted++;
                if (opts.forceRender) {
                    this.renderOnce();
                    renders++;
                }
            }
        } finally {
            if (!prev) this.suspendRemoteInterp(false);
        }
        return { stampsEmitted, renders };
    }

    /** PNG data-URL of a per-layer surface canvas. Returns null if unknown layer. */
    dumpLayerCanvas(layer: number): string | null {
        const s = this.game['trackLayerCanvases']?.get(layer);
        return s ? s.canvas.toDataURL('image/png') : null;
    }

    /**
     * PNG data-URL of a per-layer trails canvas, composited from its tiles
     * into a single image (TiledCanvas internal storage is per-tile).
     */
    dumpTrailsCanvas(layer: number): string | null {
        const trails = this.game['trailsByLayer']?.get(layer);
        if (!trails) return null;
        const w = trails['width'] ?? this.game.mapSize.width;
        const h = trails['height'] ?? this.game.mapSize.height;
        const out = document.createElement('canvas');
        out.width = w;
        out.height = h;
        const cx = out.getContext('2d')!;
        // S43.2 — tiles are sparse now; iterate allocated tiles only.
        trails.forEachAllocatedTile((tile, ox, oy) => {
            cx.drawImage(tile, ox, oy);
        });
        return out.toDataURL('image/png');
    }

    /** PNG data-URL of the current main composited canvas. */
    dumpComposite(): string {
        return this.game['ctx'].canvas.toDataURL('image/png');
    }

    /**
     * S43.1 — categorized canvas backing-store report (bytes = w×h×4;
     * trails report allocated tiles vs grid capacity). Run after a
     * track load to see where canvas memory goes on this device.
     */
    dumpCanvasMemory(): import('../debug/collectCanvasMemory').CanvasMemoryDump {
        return collectCanvasMemory(this.game);
    }

    /** Current per-layer alpha as computed by WorldRenderer.compositeTrack. */
    getLayerAlphas(): Record<number, number> {
        const wr = this.game['worldRenderer'];
        if (!wr || !wr['lastFrameAlpha']) return {};
        const out: Record<number, number> = {};
        for (const [L, a] of wr['lastFrameAlpha']) out[L] = +a.toFixed(4);
        return out;
    }

    /** Map of which trails canvases currently exist (layer → has-content). */
    listTrailLayers(): number[] {
        const m = this.game['trailsByLayer'];
        return m ? [...m.keys()] : [];
    }

    /** Probe Track.isUnderRealBridgeCrossing directly. */
    probeIsUnderRealBridgeCrossing(x: number, y: number, lower: number, higher: number): boolean | null {
        return (this.game.track as any).isUnderRealBridgeCrossing(x, y, lower, higher);
    }

    /**
     * E14.6 — Return the nearest centerline sample of `layer` to (x, y),
     * with its per-sample bridgeOver annotation. Used by debug probes
     * to understand why isUnderRealBridgeCrossing returned what it did.
     */
    probeNearestSample(x: number, y: number, layer: number): { idx: number; x: number; y: number; bridgeOver: boolean; dist: number } | null {
        const samples = (this.game.track as any).centerlineSamples ?? [];
        const ann = (this.game.track as any).centerlineAnnotations ?? [];
        let bestSq = Infinity, bestIdx = -1;
        for (let i = 0; i < samples.length; i++) {
            if (ann[i]?.layer !== layer) continue;
            const s = samples[i];
            const dx = s.x - x, dy = s.y - y;
            const sq = dx * dx + dy * dy;
            if (sq < bestSq) { bestSq = sq; bestIdx = i; }
        }
        if (bestIdx < 0) return null;
        const s = samples[bestIdx];
        return { idx: bestIdx, x: s.x, y: s.y, bridgeOver: ann[bestIdx].bridgeOver, dist: Math.sqrt(bestSq) };
    }

    /** Test isolation: reset per-layer alpha / post-exit suppression state. */
    resetLayerStates(): void {
        const wr: any = this.game['worldRenderer'];
        if (wr?.resetLayerStates) wr.resetLayerStates();
    }

    /**
     * Replay-probe hook (E14.1): run ONLY the layer-management portion of a
     * sim tick (transition polygons; E14.2 removed runtime geo-snap)
     * against the car's current pose. Returns the new car.layer. Lets a
     * probe ask "given the car is at THIS XY on THIS layer, does the
     * runtime promote/demote it?" without running physics, collisions,
     * input, etc.
     */
    runLayerTickOnce(): number {
        const lp = this.game['playerManager']?.getLocalPlayer?.();
        if (!lp) return -1;
        const lt: any = this.game['layerTransitions'];
        if (lt?.apply) lt.apply(lp.car);
        return lp.car.layer;
    }

    /** Current car.layer (after any auto-snap from runLayerTickOnce). */
    getCarLayer(): number {
        return this.game['playerManager']?.getLocalPlayer?.()?.car?.layer ?? -1;
    }

    /** Probe Track.distanceToLayerChunks directly. */
    probeDistanceToLayer(x: number, y: number, layer: number): number {
        return this.game.track.distanceToLayerChunks(x, y, layer);
    }

    /** Probe LayerTransitionController.distanceToNearestTransitionInvolving directly. */
    probeDistanceToNearestTransition(x: number, y: number, layer: number): number {
        const lt: any = this.game['layerTransitions'];
        return lt?.distanceToNearestTransitionInvolving?.(x, y, layer) ?? Infinity;
    }

    /** Read pixel from per-layer surface canvas at WORLD XY. */
    samplePixelLayer(layer: number, wx: number, wy: number): { r: number; g: number; b: number; a: number } | null {
        const s = this.game['trackLayerCanvases']?.get(layer);
        if (!s) return null;
        // S43.3 — surfaces are content-AABB-sized; map world → local.
        // Outside the canvas the full-map equivalent was transparent.
        const lx = Math.floor(wx) - s.originX;
        const ly = Math.floor(wy) - s.originY;
        if (lx < 0 || ly < 0 || lx >= s.canvas.width || ly >= s.canvas.height) {
            return { r: 0, g: 0, b: 0, a: 0 };
        }
        const d = s.canvas.getContext('2d')!.getImageData(lx, ly, 1, 1).data;
        return { r: d[0], g: d[1], b: d[2], a: d[3] };
    }

    /**
     * E18.4 — diagnostics for every active ramp transition. Returns the
     * gameplay polygon (world units), the renderExtension scalar, and
     * the four screen-space corner positions the renderer will project
     * for the tilted warp at the current camera/canvas state. Lets the
     * ramp-eval probe inspect geometry numerically (no screenshot
     * needed for "is the warp where I think it is").
     */
    getRampDiagnostics(): Array<{
        id: string;
        fromLayer: number;
        toLayer: number;
        polygon: number[][];
        renderExtension: number;
        warpScreen: { v0: [number, number]; v1: [number, number]; v2: [number, number]; v3: [number, number] };
        factorLo: number;
        factorHi: number;
    }> {
        const lt: any = this.game['layerTransitions'];
        const transitions: any[] = lt?.getTransitions?.() ?? [];
        if (transitions.length === 0) return [];
        const cs = this.game['canvasSize'];
        const ws = this.game['worldScale'] ?? 1;
        const cam = this.game['camera'];
        if (!cs || !cam) return [];
        const canvasCenterX = cs.width / 2;
        const canvasCenterY = cs.height / 2;
        const pivotX = canvasCenterX / ws - cam.position.x;
        const pivotY = canvasCenterY / ws - cam.position.y;
        // KEEP IN SYNC with WorldRenderer.compositeTrack's perspective constants.
        const CAMERA_HEIGHT = 20;
        const MAX_FACTOR = 10;
        const factor = (L: number): number => {
            const distance = CAMERA_HEIGHT - L;
            const minDistance = CAMERA_HEIGHT / MAX_FACTOR;
            return distance < minDistance ? MAX_FACTOR : CAMERA_HEIGHT / distance;
        };
        const out: Array<any> = [];
        for (const t of transitions) {
            if (t.fromLayer === t.toLayer || !t.polygon || t.polygon.length < 4) continue;
            const lo = Math.min(t.fromLayer, t.toLayer);
            const hi = Math.max(t.fromLayer, t.toLayer);
            const fromIsLo = t.fromLayer === lo;
            const kLo = ws * factor(lo);
            const kHi = ws * factor(hi);
            const kFor = (idx: number): number => {
                const isFromSide = idx === 0 || idx === 3;
                const onLow = isFromSide ? fromIsLo : !fromIsLo;
                return onLow ? kLo : kHi;
            };
            const screen = (idx: number): [number, number] => {
                const k = kFor(idx);
                return [
                    canvasCenterX + (t.polygon[idx][0] - pivotX) * k,
                    canvasCenterY + (t.polygon[idx][1] - pivotY) * k,
                ];
            };
            out.push({
                id: t.id,
                fromLayer: t.fromLayer,
                toLayer: t.toLayer,
                polygon: t.polygon.map((p: number[]) => [p[0], p[1]]),
                renderExtension: t.renderExtension ?? 0,
                warpScreen: { v0: screen(0), v1: screen(1), v2: screen(2), v3: screen(3) },
                factorLo: factor(lo),
                factorHi: factor(hi),
            });
        }
        return out;
    }

    /** Read pixel from per-layer trails canvas at WORLD XY. */
    samplePixelTrails(layer: number, wx: number, wy: number): { r: number; g: number; b: number; a: number } | null {
        const trails = this.game['trailsByLayer']?.get(layer);
        if (!trails) return null;
        const tileSize: number = trails['tileSize'] ?? 1024;
        const tx = Math.floor(wx / tileSize), ty = Math.floor(wy / tileSize);
        const tile = trails['tiles']?.[ty]?.[tx];
        if (!tile) return null;
        const lx = Math.floor(wx - tx * tileSize), ly = Math.floor(wy - ty * tileSize);
        const d = tile.getContext('2d').getImageData(lx, ly, 1, 1).data;
        return { r: d[0], g: d[1], b: d[2], a: d[3] };
    }

    /** Read pixel from the main composite canvas at WORLD XY (camera-transformed). */
    samplePixelComposite(wx: number, wy: number): { r: number; g: number; b: number; a: number } {
        const ctx = this.game['ctx'];
        const ws = this.game['worldScale'] ?? 1;
        const cam = this.game['camera'].position;
        const sx = Math.round((wx + cam.x) * ws);
        const sy = Math.round((wy + cam.y) * ws);
        const d = ctx.getImageData(sx, sy, 1, 1).data;
        return { r: d[0], g: d[1], b: d[2], a: d[3] };
    }

    /** Read a single pixel from the main composite canvas at exact SCREEN x,y. */
    samplePixelScreen(sx: number, sy: number): { r: number; g: number; b: number; a: number } {
        const ctx = this.game['ctx'];
        const d = ctx.getImageData(Math.round(sx), Math.round(sy), 1, 1).data;
        return { r: d[0], g: d[1], b: d[2], a: d[3] };
    }

    /** Project a world point to screen using a specific layer's parallax factor. */
    worldToScreenForLayer(layer: number, wx: number, wy: number): { sx: number; sy: number } {
        const ws = this.game['worldScale'] ?? 1;
        const wr: any = this.game['worldRenderer'];
        const factor: number = wr?.['lastParallaxFactor']?.get?.(layer) ?? 1;
        const cs = this.game['canvasSize'] ?? { width: 0, height: 0 };
        const cam = this.game['camera'].position;
        const pivotX = cs.width / (2 * ws) - cam.x;
        const pivotY = cs.height / (2 * ws) - cam.y;
        const k = ws * factor;
        return {
            sx: cs.width / 2 + (wx - pivotX) * k,
            sy: cs.height / 2 + (wy - pivotY) * k,
        };
    }

    /**
     * E21 — pin time-of-day (0..1, 0=midnight, 0.5=noon). Auto-cycle
     * pauses while overridden. Pass null to release.
     */
    setTimeOfDay(t: number | null): void {
        this.game.setTimeOfDayOverride(t);
    }

    /** E21 — current day-cycle state (active value + auto flag). */
    getTimeOfDay(): { t: number; auto: boolean } {
        return { t: this.game.getActiveTimeOfDay(), auto: this.game.isDayCycleAuto() };
    }

    /** E26 — list the auto-placed street lamps for the current track. */
    getStreetLamps(): Array<{ x: number; y: number; roadLayer: number; radius: number; bulbHeight: number }> {
        const track = this.game['track'];
        if (!track || typeof track.getStreetLamps !== 'function') return [];
        return track.getStreetLamps().map((l: { x: number; y: number; roadLayer: number; radius: number; bulbHeight: number }) => ({
            x: l.x,
            y: l.y,
            roadLayer: l.roadLayer,
            radius: l.radius,
            bulbHeight: l.bulbHeight,
        }));
    }

    /** E26 — force a fresh lighting bake regardless of the 200ms gate. */
    rebakeLighting(): number {
        const track = this.game['track'];
        if (!track || typeof track.bakeLighting !== 'function') return -1;
        return track.bakeLighting(true);
    }

    /**
     * E38.1 — extras chunk geometry exposed for diagnostics.
     *
     * Returns one entry per chunk (matching `extraBoundariesForRender`
     * index): the layer it paints on, its bridgeOver flag, and its
     * polygons (one or more closed rings). Used by the wh00p probe to
     * (a) draw bake-time occluder overlays and (b) reproduce the
     * runtime shadow projection math.
     */
    getExtraChunks(): Array<{ layer: number; bridgeOver: boolean; rings: number[][][] }> {
        const track: any = this.game['track'];
        if (!track) return [];
        const boundaries = track.getExtraBoundariesForRender?.() ?? [];
        const layerGeo = track['layerGeo'];
        const layers: number[] = layerGeo?.getLayerForRender?.() ?? [];
        const bridgeOvers: boolean[] = layerGeo?.getBridgeOverForRender?.() ?? [];
        const out: Array<{ layer: number; bridgeOver: boolean; rings: number[][][] }> = [];
        for (let i = 0; i < boundaries.length; i++) {
            out.push({
                layer: layers[i] ?? 0,
                bridgeOver: !!bridgeOvers[i],
                rings: boundaries[i] ?? [],
            });
        }
        return out;
    }

    /**
     * E38.1 — return a PNG dataURL of the per-layer surface canvas
     * `WorldRenderer.layerCanvases.get(layer)`. This is the very canvas
     * that `ShadowRenderer.drawShadowsForReceiver` clips its projected
     * shadow polygons against via `destination-in surface`. If a region
     * is alpha=0 here, the runtime shadow pass cannot paint into it.
     * Returns null when the layer has no road canvas (terrain-only
     * layer, or composite hasn't run yet).
     */
    dumpLayerSurfaceCanvas(layer: number): string | null {
        const wr: any = this.game['worldRenderer'];
        const map: Map<number, import('../render/types').LayerSurface> | null = wr?.['layerCanvases'] ?? null;
        const canvas = map?.get(layer)?.canvas ?? null;
        if (!canvas) return null;
        return canvas.toDataURL('image/png');
    }

    /**
     * E40-prep — pin the camera to a world XY for screenshot purposes.
     * Survives the camera lerp by repinning + re-rendering until the
     * camera and the requested XY agree within a pixel.
     *
     * The local car is teleported to the same XY so the follow-camera
     * doesn't drag the view back. Probes that want the car visible at
     * the same XY get it for free; probes that don't can hide the car
     * (`hideLocalCar()` — not yet implemented; ask if needed).
     */
    pinCameraToWorld(wx: number, wy: number, frames: number = 8): void {
        const cam = this.game['camera'];
        const cs = this.game['canvasSize'];
        const ws = this.game['worldScale'] ?? 1;
        if (!cam || !cs) return;
        const tx = -wx + (cs.width / ws) / 2;
        const ty = -wy + (cs.height / ws) / 2;
        // Park the car at the camera target so the follow lerp can't
        // drag the view away.
        this.setLocalCarPose(wx, wy, 0, 0, 0, 0);
        const car = this.game['playerManager']?.getLocalPlayer?.()?.car;
        if (car) {
            if (car.prevPos) { car.prevPos.x = wx; car.prevPos.y = wy; }
            if (typeof car.prevAngle === 'number') car.prevAngle = 0;
        }
        for (let i = 0; i < frames; i++) {
            cam.position.x = tx;
            cam.position.y = ty;
            if (cam['target']) { cam['target'].x = wx; cam['target'].y = wy; }
            this.renderOnce();
        }
    }

    /**
     * E40-prep — capture the live main-canvas composite as a PNG
     * dataURL. This is what the player actually sees (parallax +
     * layer composition applied). Use after `pinCameraToWorld`.
     */
    dumpScreenComposite(): string | null {
        const screenCanvas = document.querySelector('#sketch-holder canvas') as HTMLCanvasElement | null;
        if (!screenCanvas) return null;
        return screenCanvas.toDataURL('image/png');
    }

    /**
     * E40-prep — install a one-shot click listener on the main canvas.
     * On the next click anywhere in the playfield, capture the screen
     * XY, reverse-project to world XY using the local player's parallax
     * factor, and store `{ screen, world, layer, t }` on
     * `window.__SWAYTRACE_LAST_CLICK__`. Probes poll for it via
     * `getLastClick()`.
     *
     * Multiple clicks accumulate as a list, so the user can mark
     * several spots in one session.
     */
    installClickCapture(): void {
        const wAny = window as unknown as {
            __SWAYTRACE_CLICKS__?: Array<{ screen: { x: number; y: number }; world: { x: number; y: number }; layer: number; t: number }>;
            __SWAYTRACE_CLICK_INSTALLED__?: boolean;
        };
        if (wAny.__SWAYTRACE_CLICK_INSTALLED__) return;
        wAny.__SWAYTRACE_CLICK_INSTALLED__ = true;
        if (!wAny.__SWAYTRACE_CLICKS__) wAny.__SWAYTRACE_CLICKS__ = [];
        const screenCanvas = document.querySelector('#sketch-holder canvas') as HTMLCanvasElement | null;
        if (!screenCanvas) return;
        screenCanvas.addEventListener('click', (ev: MouseEvent) => {
            const rect = screenCanvas.getBoundingClientRect();
            const sx = (ev.clientX - rect.left) * (screenCanvas.width / rect.width);
            const sy = (ev.clientY - rect.top) * (screenCanvas.height / rect.height);
            // Reverse-project through the local player's parallax factor.
            const ws = this.game['worldScale'] ?? 1;
            const cs = this.game['canvasSize'] ?? { width: 0, height: 0 };
            const cam = this.game['camera'].position;
            const lp = this.game['playerManager']?.getLocalPlayer?.();
            const layer = lp?.car?.layer ?? 0;
            const wr = this.game['worldRenderer'] as unknown as { lastParallaxFactor?: Map<number, number> } | undefined;
            const factor = wr?.lastParallaxFactor?.get(layer) ?? 1;
            const pivotX = cs.width / (2 * ws) - cam.x;
            const pivotY = cs.height / (2 * ws) - cam.y;
            const k = ws * factor;
            const wx = pivotX + (sx - cs.width / 2) / k;
            const wy = pivotY + (sy - cs.height / 2) / k;
            wAny.__SWAYTRACE_CLICKS__!.push({
                screen: { x: Math.round(sx), y: Math.round(sy) },
                world: { x: +wx.toFixed(1), y: +wy.toFixed(1) },
                layer,
                t: Date.now(),
            });
            // Visible flash so the user knows the click registered.
            const ctx = screenCanvas.getContext('2d');
            if (ctx) {
                ctx.save();
                ctx.setTransform(1, 0, 0, 1, 0, 0);
                ctx.fillStyle = 'rgba(255, 200, 0, 0.6)';
                ctx.beginPath();
                ctx.arc(sx, sy, 12, 0, Math.PI * 2);
                ctx.fill();
                ctx.restore();
            }
        });
    }

    /**
     * E40-prep — read the most recent captured click(s).
     * Returns the list of `{ screen, world, layer, t }` entries since
     * `installClickCapture` was called.
     */
    getLastClicks(): Array<{ screen: { x: number; y: number }; world: { x: number; y: number }; layer: number; t: number }> {
        const wAny = window as unknown as {
            __SWAYTRACE_CLICKS__?: Array<{ screen: { x: number; y: number }; world: { x: number; y: number }; layer: number; t: number }>;
        };
        return wAny.__SWAYTRACE_CLICKS__ ?? [];
    }

    /**
     * E38.1 — current day-cycle light vector as the renderer sees it.
     *
     * Returns `{ angle, elevation, shadowStrength }` where angle is in
     * degrees (0 = +y direction, increases CW) and shadowStrength is
     * `frameShadowStrength` (the 0..1 multiplier applied to the 0.45
     * baseline shadow alpha). The probe reproduces the runtime
     * `(sx, sy) = (sin a / elev, -cos a / elev)` projection from this
     * for the day-shadow overlay.
     */
    getLightState(): { angle: number; elevation: number; shadowStrength: number } | null {
        const dc: any = this.game['dayCycle'];
        if (!dc) return null;
        const light = dc.getCurrentLight?.();
        const ss = dc.getCurrentShadowStrength?.();
        if (!light) return null;
        return {
            angle: light.angle,
            elevation: light.elevation,
            shadowStrength: typeof ss === 'number' ? ss : 1.0,
        };
    }

    /**
     * E15 follow-up — parallax-aware composite sample for a specific
     * layer. Layer canvases are rendered with a per-layer parallax
     * transform (factor depends on layer-distance from player); a naive
     * camera-based sample lands at the wrong pixel for non-player layers.
     * This applies the most recent frame's factor for `layer` to find
     * the rendered screen pixel.
     */
    samplePixelCompositeForLayer(layer: number, wx: number, wy: number): { r: number; g: number; b: number; a: number } {
        const ctx = this.game['ctx'];
        const ws = this.game['worldScale'] ?? 1;
        const wr: any = this.game['worldRenderer'];
        const factor: number = wr?.['lastParallaxFactor']?.get?.(layer) ?? 1;
        const cs = this.game['canvasSize'] ?? { width: 0, height: 0 };
        const cam = this.game['camera'].position;
        // Pivot = world point the camera frames at canvas center (matches
        // compositeTrack's per-layer setTransform).
        const pivotX = cs.width / (2 * ws) - cam.x;
        const pivotY = cs.height / (2 * ws) - cam.y;
        const k = ws * factor;
        const sx = Math.round(cs.width / 2 + (wx - pivotX) * k);
        const sy = Math.round(cs.height / 2 + (wy - pivotY) * k);
        const d = ctx.getImageData(sx, sy, 1, 1).data;
        return { r: d[0], g: d[1], b: d[2], a: d[3] };
    }

    // ---------- session-reload probe support (E28.7) ----------

    /** Per-tab session identity (sessionStorage). */
    getSessionId(): string {
        return this.game['sessionClient']?.getSessionId?.() ?? '';
    }

    /** Current local-car pose for assertion. */
    getLocalCarPose(): { x: number; y: number; angle: number; layer: number } | null {
        const lp = this.game['playerManager']?.getLocalPlayer?.();
        if (!lp) return null;
        const car = lp.car;
        return {
            x: car.position.x,
            y: car.position.y,
            angle: car.angle ?? 0,
            layer: typeof (car as any).layer === 'number' ? (car as any).layer : 0,
        };
    }

    /** Currently loaded track id (matches session.trackName). */
    getCurrentTrackId(): string {
        return this.game['session']?.trackName ?? '';
    }

    /** Persisted best-lap ms for a given trackId (cache read). */
    getBestForTrack(trackName: string): number | null {
        const pm = this.game['playerManager'];
        const lp = pm?.getLocalPlayer?.();
        if (!pm?.getBestFor || !lp) return null;
        return pm.getBestFor(trackName, lp.id);
    }

    /** E29.6 debug — read the trackId the NetworkController is stamping onto outbound messages. */
    getOutboundTrackId(): string {
        const net: any = this.game['net'];
        return net?.contextTrackId ?? '';
    }

    /** E29.6 debug — last meta payload received per remote id. */
    getLastRemoteMeta(): Record<string, any> {
        const pm: any = this.game['playerManager'];
        return pm?.getLastRemoteMeta?.() ?? {};
    }

    /** E29.6 debug — read the local player's trackName (the filter compare key). */
    getLocalPlayerTrackName(): string {
        const lp: any = this.game['playerManager']?.getLocalPlayer?.();
        return lp?.trackName ?? '';
    }

    /**
     * P095 — single-call multiplayer diagnostic. Run on each browser:
     *   window.__SWAYTRACE_AGENT__.diagnoseMP()
     * Returns local + outbound + remote view so we can tell exactly
     * why the trackId filter is or isn't matching.
     */
    diagnoseMP(): Record<string, any> {
        const pm: any = this.game['playerManager'];
        const lp = pm?.getLocalPlayer?.();
        const rc: any = this.game['roomController'];
        const sc: any = this.game['sessionClient'];
        return {
            mySessionId: sc?.getSessionId?.() ?? null,
            myLocalPlayerTrackName: lp?.trackName ?? null,
            mySessionTrackName: this.game['session']?.trackName ?? null,
            myOutboundTrackId: (this.game['net'] as any)?.contextTrackId ?? null,
            myRoomId: rc?.currentRoomId ?? null,
            isHost: !!rc?.isHost,
            roomCurrentTrackId: rc?.room?.currentTrackId ?? null,
            roomParticipantCount: rc?.room?.participantCount ?? null,
            netStats: pm?.getNetStats?.() ?? null,
            lastRemoteMeta: pm?.getLastRemoteMeta?.() ?? {},
            remotePlayersRendering: Object.keys(pm?.getPlayers?.() ?? {}).filter((k: string) => k !== lp?.id),
        };
    }

    // ---------- room probe helpers (E31.6) ----------

    /** Current roomId (sessionId when in a temp session). */
    getCurrentRoomId(): string {
        return this.game['roomController']?.currentRoomId ?? '';
    }

    /** True when hosting; false when joined as participant or in temp. */
    isRoomHost(): boolean {
        return !!this.game['roomController']?.isHost;
    }

    /** E54.3 — the current room summary (null in temp sessions). */
    getRoomSummary(): import('../net/SessionClient').RoomSummary | null {
        return this.game['roomController']?.room ?? null;
    }

    /** E55.1 — the local player's current car type (probe helper). */
    getLocalCarType(): string {
        return (this.game as any).session?.carType ?? '';
    }

    /** E56.4 — current signed-in account (probe helper). */
    async getAuthInfo(): Promise<import('../net/AuthClient').AccountInfo | null> {
        const { fetchMe } = await import('../net/AuthClient');
        return fetchMe();
    }

    async hostRoom(name: string): Promise<string> {
        const rc = this.game['roomController'];
        if (!rc) return '';
        // E53.5 — seed the room with the current track, mirroring the
        // real SessionPanel host flow (rooms with an empty currentTrackId
        // reject race lap finishes as track mismatches).
        const created = await rc.host(name, this.getCurrentTrackId() || undefined);
        return created?.id ?? '';
    }

    async joinRoom(roomId: string): Promise<boolean> {
        const rc = this.game['roomController'];
        if (!rc) return false;
        const r = await rc.join(roomId);
        return !!r;
    }

    async leaveRoom(): Promise<void> {
        await this.game['roomController']?.leave();
    }

    async setRoomTrack(trackId: string): Promise<boolean> {
        const rc = this.game['roomController'];
        if (!rc) return false;
        const r = await rc.setTrack(trackId);
        return !!r;
    }

    /** E29.6 — list remote players currently being interpolated (excludes the local player). */
    getRemotePlayers(): Array<{ id: string; name: string; carType: string; trackName: string; x: number; y: number; boosting: boolean }> {
        const pm: any = this.game['playerManager'];
        const local = pm?.getLocalPlayer?.();
        const players = pm?.getPlayers?.() ?? {};
        const out: Array<any> = [];
        for (const id of Object.keys(players)) {
            if (local && id === local.id) continue;
            const p = players[id];
            out.push({
                id: p.id,
                name: p.name ?? '',
                carType: p.car?.carType?.name ?? '',
                trackName: p.trackName ?? '',
                x: p.car?.position?.x ?? 0,
                y: p.car?.position?.y ?? 0,
                boosting: !!p.remoteBoosting,
            });
        }
        return out;
    }

    /** E29.6 — count lap-finish toasts received so far in this session (test helper). */
    getRemoteLapFinishCount(): number {
        const g: any = this.game;
        return g.__mpLapFinishCount ?? 0;
    }

    // ---------- netcode probe helpers (E52.1) ----------

    /**
     * Single-call netcode diagnostic: transport state, perceived
     * remote-render delay stats, effect-parity counter, drop stats.
     */
    getNetDiag(): {
        connected: boolean;
        remoteDelay: { count: number; meanMs: number | null; p90Ms: number | null; maxMs: number | null };
        remoteBurstsReceived: number;
        roomEventsReceived: number;
        accepted: number;
        droppedTrackMismatch: number;
        interpDelayMs: number;
        interpDebug: { gapCount: number; p90GapMs: number | null; delayMs: number } | null;
        maxRemoteJump: number;
    } {
        const pm: any = this.game['playerManager'];
        const net: any = this.game['net'];
        const netStats = pm?.getNetStats?.() ?? { accepted: 0, droppedTrackMismatch: 0 };
        return {
            connected: !!net?.connected,
            remoteDelay: pm?.getRemoteDelayStats?.() ?? { count: 0, meanMs: null, p90Ms: null, maxMs: null },
            remoteBurstsReceived: net?.getRemoteBurstsReceived?.() ?? 0,
            roomEventsReceived: net?.getRoomEventsReceived?.() ?? 0,
            accepted: netStats.accepted,
            droppedTrackMismatch: netStats.droppedTrackMismatch,
            interpDelayMs: net?.getInterpolationDelayMs?.() ?? 0,
            interpDebug: net?.getInterpDelayDebug?.() ?? null,
            maxRemoteJump: pm?.getMaxRemoteJump?.() ?? 0,
        };
    }

    /** E52.4 — probe hooks: jitter simulation + jump-detector reset. */
    setSnapshotJitterSim(maxMs: number): void {
        (this.game['net'] as any)?.setSnapshotJitterSim?.(maxMs);
    }
    resetMaxRemoteJump(): void {
        (this.game['playerManager'] as any)?.resetMaxRemoteJump?.();
    }

    /** Queue a synthetic outbound spark burst (effect-parity assertions). */
    queueTestSparkBurst(x: number, y: number): void {
        (this.game['net'] as any)?.queueTestSparkBurst?.(x, y);
    }

    /** E52.2 — simulate a network drop; the reconnect path takes over. */
    forceDropConnection(): void {
        (this.game['net'] as any)?.forceDropConnection?.();
    }

    // ---------- race probe helpers (E53.2) ----------

    /** Host-only: start a race in the current room. */
    async startRace(durationMs?: number): Promise<boolean> {
        const rc: any = this.game['roomController'];
        const sc: any = this.game['sessionClient'];
        if (!rc?.room || !sc) return false;
        const r = await sc.startRace(rc.room.id, durationMs);
        return !!r;
    }

    /** Host-only: abort the current race. */
    async abortRace(): Promise<boolean> {
        const rc: any = this.game['roomController'];
        const sc: any = this.game['sessionClient'];
        if (!rc?.room || !sc) return false;
        const r = await sc.abortRace(rc.room.id);
        return !!r;
    }

    /** Current race view: server snapshot + clock-derived effective phase. */
    getRaceState(): {
        snapshot: import('../server/raceMachine').RaceSnapshot | null;
        effectivePhase: string;
        msUntilPhaseEnd: number;
        inputFrozen: boolean;
    } {
        const race = (this.game as any).raceController;
        const serverNow = (this.game as any).net.getServerTime();
        const phase = race.effectivePhase(serverNow);
        return {
            snapshot: race.race,
            effectivePhase: phase,
            msUntilPhaseEnd: race.msUntilPhaseEnd(serverNow),
            inputFrozen: phase === 'countdown',
        };
    }

    /** Queue a synthetic lap finish (race integration probes). */
    queueRaceLapFinish(lapMs: number): void {
        const g: any = this.game;
        const lp = g.playerManager?.getLocalPlayer?.();
        if (!lp) return;
        g.net?.queueLapFinish?.({
            playerId: lp.id,
            playerName: lp.name || 'probe',
            trackId: this.getCurrentTrackId(),
            lapMs,
            lapNumber: 1,
        });
    }

    /** Force the pose-save scheduler tick to fire now (bypasses 2 s debounce). Awaits the POST. */
    async savePoseNow(): Promise<void> {
        const g: any = this.game;
        if (typeof g.maybeSavePose !== 'function') return;
        await g.maybeSavePose();
    }

    /** Push a synthetic best lap to the server (skips the lap-completion path). Awaits the POST. */
    async pushSyntheticBestLap(trackName: string, bestMs: number, path: Array<[number, number]>): Promise<void> {
        const pm: any = this.game['playerManager'];
        const lp = pm?.getLocalPlayer?.();
        if (!pm || !lp) return;
        // Reach into the private saveBest so we exercise the same code
        // path a real lap completion would. saveBest now returns a
        // Promise that resolves when the POST round-trips.
        await pm.saveBest(trackName, lp.id, bestMs, path);
    }

    /**
     * E28.7 probe helper — clear any pending start-line spawn that's
     * queued from a recent loadTrack so a subsequent setLocalCarPose
     * isn't immediately overwritten on the next simStep.
     */
    clearPendingSpawn(): void {
        const g: any = this.game;
        g.pendingSpawn = null;
    }

    /** Last per-layer parallax factor used by compositeTrack. */
    getLayerParallaxFactors(): Record<number, number> {
        const wr: any = this.game['worldRenderer'];
        const map: Map<number, number> | undefined = wr?.['lastParallaxFactor'];
        if (!map) return {};
        const out: Record<number, number> = {};
        for (const [L, f] of map) out[L] = +f.toFixed(4);
        return out;
    }

    /** Centerline samples (world units) + their bridgeOver / layer annotations. */
    getCenterline(): { x: number; y: number; layer: number; bridgeOver: boolean }[] {
        const samples = this.game.track['centerlineSamples'] ?? [];
        const ann = this.game.track['centerlineAnnotations'] ?? [];
        return samples.map((s: any, i: number) => ({
            x: s.x, y: s.y,
            layer: ann[i]?.layer ?? 0,
            bridgeOver: ann[i]?.bridgeOver ?? false,
        }));
    }
}

export default AgentFacade;
