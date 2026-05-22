import Game from "../Game";
import { BezierNode, TrackBundle } from "../editor/EditorState";
import { Serializer } from "../editor/Serializer";
import { Integrations } from "../editor/Integrations";
import TrackData from "../components/Playfield/TrackData";
import { chunkByLayer } from "../editor/LayerChunker";
import { EditorPath } from "../editor/EditorPath";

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
}

export default AgentFacade;
