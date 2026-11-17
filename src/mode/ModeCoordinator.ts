import { Dimensions } from "../utils/Utils";
import { EditorManager, EditorManagerConfig } from "./EditorManager";
import { Mode, ModeManager } from "./ModeManager";
import { GameEventBus } from "../runtime/events/GameEvents";
import GameState from "../runtime/state/GameState";
import { TrackBundle } from "../editor/EditorState";
import { isEmptyTrackBundle } from "../editor/bundleContent";
import { Serializer } from "../editor/Serializer";
import { planExit } from "./editorExit";
import { drivableRefusal } from "../editor/trackIssuesGate";

type Spawn = { x: number; y: number; angle: number };

export interface ModeCoordinatorCallbacks {
  /** Test: drive the editor's track as it is, without storing it. */
  onTestDrive: (payload: { bundle: TrackBundle; scaledMapSize: Dimensions; finishSpawn: Spawn | null }) => void;
  /**
   * The editor was left. `trackId` is what to drive now (loaded from storage
   * when `reload`); `endTestDrive` says a test copy must be dropped.
   */
  onLeaveEditor: (payload: { trackId: string; reload: boolean; endTestDrive: boolean }) => void;
  onModeChanged?: (mode: Mode) => void;
}

/** What the editor opens on. A draft (template, copy of a built-in) is not stored until saved. */
export type EditorOpenRequest =
  | { kind: "stored"; trackId: string; /** S63.9 — open the publish dialog once the track is open. */ publish?: boolean }
  | { kind: "draft"; bundle: TrackBundle };

/** The part of the editor the coordinator drives (EditorManager implements it; tests fake it). */
export interface EditorHandle {
  show(): void;
  hide(): void;
  loadCustomOrEmpty(trackId: string): void;
  loadDraft(bundle: TrackBundle): void;
  isDirty(): boolean;
  getWorkingBundle(): TrackBundle | null;
  /** True only when the track reached storage. */
  saveCurrent(): boolean;
  toTestBundle(): { bundle: TrackBundle; scaledMapSize: Dimensions; finishSpawn: Spawn | null };
  setExitPrompt(open: boolean): void;
  /** E63.5 — offer unsaved work from an earlier session for the track just opened. */
  offerDraft(): void;
  /** E63.5 — drop the stored draft. */
  clearDraft(): void;
  showMessage(text: string): void;
  /** S63.9 — open the publish dialog (after the restore question, if one is open). */
  openPublish(): void;
}

export interface ModeCoordinatorOptions {
  canvas: HTMLCanvasElement;
  eventBus: GameEventBus;
  state: GameState;
  editorConfig: EditorManagerConfig;
  callbacks: ModeCoordinatorCallbacks;
  /** Is a track with this id already saved in the browser? (injectable for tests) */
  isTrackStored?: (trackId: string) => boolean;
  /** Use this editor instead of building an EditorManager (tests). */
  editor?: EditorHandle;
}

/**
 * One editor session runs from opening the editor until it is left through
 * Exit (or the menu toggle, keys, the agent, which all end in `requestExit`
 * or `exitEditor`). A test drive pauses the session: the editor keeps its
 * unsaved state, and opening the editor again returns to it.
 */
interface EditorSession {
  /** The track being driven when the editor opened; where a discard of a never-stored track returns. */
  trackBefore: string;
  testing: boolean;
  /** A test drive ran in this session, so the play side shows the test copy. */
  tested: boolean;
}

export class ModeCoordinator {
  private readonly canvas: HTMLCanvasElement;
  private readonly eventBus: GameEventBus;
  private readonly state: GameState;
  private readonly callbacks: ModeCoordinatorCallbacks;
  private editorManager: EditorManager | null = null;
  private editor: EditorHandle | null = null;
  private modeManager: ModeManager | null = null;
  private session: EditorSession | null = null;
  private unsubscribe: Array<() => void> = [];

  constructor(private readonly options: ModeCoordinatorOptions) {
    this.canvas = options.canvas;
    this.eventBus = options.eventBus;
    this.state = options.state;
    this.callbacks = options.callbacks;
  }

  initialize(): void {
    if (this.editor || this.modeManager) {
      return;
    }

    if (this.options.editor) {
      this.editor = this.options.editor;
    } else {
      const editorConfig: EditorManagerConfig = {
        ...this.options.editorConfig,
        callbacks: {
          ...(this.options.editorConfig.callbacks ?? {}),
          onRequestTest: () => this.eventBus.emit("editor:requestTest"),
          onRequestExit: () => this.requestExit(),
          onExitChoice: (choice) => this.exitEditor(choice),
        },
      };
      this.editorManager = new EditorManager(editorConfig);
      this.editorManager.create();
      this.editor = this.editorManager;
    }
    this.editor.hide();

    // The mode flag only; loading and leaving are decided here.
    this.modeManager = new ModeManager({
      onEnterPlay: () => this.showPlay(),
      onEnterBuild: () => this.showEditor(),
    });

    this.unsubscribe.push(
      this.eventBus.on("ui:toggleEditor", () => this.toggle()),
      this.eventBus.on("editor:requestTest", () => this.testDrive()),
    );
  }

  dispose(): void {
    for (const off of this.unsubscribe) {
      off();
    }
    this.unsubscribe = [];
  }

  getModeManager(): ModeManager | null {
    return this.modeManager;
  }

  getEditorManager(): EditorManager | null {
    return this.editorManager;
  }

  isTestDriving(): boolean {
    return this.session?.testing ?? false;
  }

  /** The menu's editor button and the P key: open the editor, or leave it the same way Exit does. */
  toggle(): void {
    if (this.modeManager?.isBuildMode()) {
      this.requestExit();
    } else {
      this.openEditor();
    }
  }

  /** Agent/probe path. Leaves through the same logic as Exit, choosing "save". */
  enterPlayMode(): void {
    if (this.modeManager?.isBuildMode()) this.exitEditor("save");
  }

  enterBuildMode(): void {
    this.openEditor();
  }

  /**
   * Open the editor. Without a request it opens the track being driven
   * (or an empty track for a built-in). While a test drive holds unsaved
   * work, it returns to that work whatever was asked.
   */
  openEditor(request?: EditorOpenRequest): void {
    if (!this.editor || !this.modeManager) return;
    if (this.modeManager.isBuildMode()) {
      // Already editing: never drop the open work for another track.
      this.tellToExitFirst(request);
      return;
    }

    if (this.session?.testing) {
      this.session.testing = false;
      this.modeManager.enterBuildMode();
      this.tellToExitFirst(request);
      return;
    }

    const trackBefore = this.state.getSession().trackName;
    this.session = { trackBefore, testing: false, tested: false };
    if (request?.kind === "draft") {
      this.editor.loadDraft(request.bundle);
    } else {
      this.editor.loadCustomOrEmpty(request?.trackId ?? trackBefore);
    }
    this.modeManager.enterBuildMode();
    this.editor.offerDraft();
    if (request?.kind === "stored" && request.publish) this.editor.openPublish();
  }

  /** Exit button (and toggle): leave at once, or ask when unsaved work would be lost. */
  requestExit(): void {
    if (!this.modeManager?.isBuildMode()) return;
    const step = planExit(this.exitSituation());
    if (step.kind === "ask") {
      this.editor?.setExitPrompt(true);
      return;
    }
    this.leave(step.save, step.destination);
  }

  /** The exit question's answer. */
  exitEditor(choice: "save" | "discard" | "stay"): void {
    this.editor?.setExitPrompt(false);
    if (choice === "stay" || !this.modeManager?.isBuildMode()) return;
    const step = planExit(this.exitSituation(), choice);
    if (step.kind === "leave") this.leave(step.save, step.destination);
  }

  /** Test: drive the editor's track as it is, without storing it. */
  testDrive(): void {
    if (!this.editor || !this.modeManager?.isBuildMode() || !this.session) return;
    const working = this.editor.getWorkingBundle();
    const refusal = working ? drivableRefusal(working) : "There is no track to test.";
    if (refusal) {
      this.editor.showMessage(`Cannot test yet: ${refusal}`);
      return;
    }
    let payload: ReturnType<EditorHandle["toTestBundle"]>;
    try {
      payload = this.editor.toTestBundle();
    } catch (error) {
      this.eventBus.emit("runtime:error", { message: "Failed to prepare the test drive", error });
      return;
    }
    this.session.testing = true;
    this.session.tested = true;
    this.modeManager.enterPlayMode();
    this.callbacks.onTestDrive(payload);
  }

  private tellToExitFirst(request: EditorOpenRequest | undefined): void {
    const working = this.editor?.getWorkingBundle();
    if (request && working && this.requestTarget(request) !== working.id) {
      this.editor?.showMessage(`You are still editing "${working.name}". Exit it first, then open another track.`);
    }
  }

  private requestTarget(request: EditorOpenRequest): string {
    return request.kind === "draft" ? request.bundle.id : request.trackId;
  }

  private exitSituation(): { dirty: boolean; empty: boolean; stored: boolean } {
    const bundle = this.editor?.getWorkingBundle() ?? null;
    return {
      dirty: this.editor?.isDirty() ?? false,
      empty: bundle ? isEmptyTrackBundle(bundle) : true,
      stored: bundle ? this.isStored(bundle.id) : false,
    };
  }

  private leave(save: boolean, destination: "working" | "before"): void {
    if (!this.editor || !this.modeManager) return;
    if (save && !this.editor.saveCurrent()) {
      // The editor already said why; the changes stay in the editor.
      return;
    }
    const session = this.session ?? { trackBefore: this.state.getSession().trackName, testing: false, tested: false };
    const working = this.editor.getWorkingBundle();
    const trackId = destination === "working" && working ? working.id : session.trackBefore;
    // Going back to the track that was driven before needs no reload unless
    // a test drive replaced it on screen.
    const reload = destination === "working" || session.tested;
    this.session = null;
    this.modeManager.enterPlayMode();
    // The session is over: saved or discarded work needs no draft. (A test
    // drive never gets here, so it keeps the draft.)
    this.editor.clearDraft();
    this.callbacks.onLeaveEditor({ trackId, reload, endTestDrive: session.tested });
  }

  private isStored(trackId: string): boolean {
    return (this.options.isTrackStored ?? ((id: string) => Serializer.loadFromLocalStorage(id) !== null))(trackId);
  }

  private showEditor(): void {
    this.canvas.style.display = "none";
    this.editor?.show();
    this.eventBus.emit("mode:changed", { mode: Mode.Build });
    this.callbacks.onModeChanged?.(Mode.Build);
  }

  private showPlay(): void {
    this.editor?.hide();
    this.canvas.style.display = "block";
    this.eventBus.emit("mode:changed", { mode: Mode.Play });
    this.callbacks.onModeChanged?.(Mode.Play);
  }
}

export default ModeCoordinator;
