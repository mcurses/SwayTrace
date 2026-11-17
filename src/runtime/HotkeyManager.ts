/**
 * E36.4 — pure key→callback glue. Extracted from Game.ts.
 *
 * Game holds InputController + UI + the various controllers; this
 * module just wires their cross-product without bringing additional
 * state. All control flow lives in callbacks supplied by Game.
 *
 * KeyH → master chrome toggle
 * KeyU → highscore panel toggle
 * KeyL → leaderboard panel toggle
 * KeyC → toggle checkpoint overlay
 * KeyT → open Track Manager
 * KeyN → create-track-from-best-lap
 * KeyG → toggle best-lap ghost
 * KeyP → open the editor from play mode (in the editor P is the pen tool;
 *        the editor's Exit and Test buttons lead back)
 */
import { InputController } from '../InputController';
import { MountedUI } from '../ui/mount';
import { persistGhostVisible } from '../race/ghostConfig';
import { GameEventBus } from './events/GameEvents';

export interface HotkeyManagerDeps {
    input: InputController;
    ui: Pick<MountedUI, 'setVisible' | 'setHighscoreOpen' | 'setLeaderboardOpen'>;
    events: GameEventBus;
    /** Toggles the checkpoint overlay flag on Game; reads via the setter. */
    onToggleCheckpoints: () => void;
    /** Toggles build/play mode (calls modeCoordinator.toggle()). */
    onTogglePlayMode: () => void;
    /** True while the editor is open (its own hotkeys own the keyboard). */
    isBuildMode: () => boolean;
    /** Creates a synthetic track from the local best-lap path. */
    onCreateTrackFromBestLap: () => void;
    /** Returns the ghost controller (lazy, may be null until track loads). */
    getGhostController: () => { isEnabled(): boolean; setEnabled(v: boolean): void } | null;
}

export class HotkeyManager {
    constructor(private deps: HotkeyManagerDeps) {}

    /** Register every binding. Idempotent — InputController de-dupes
     * handlers per key, but call once per Game lifetime. */
    bind(): void {
        // E33.4 — per-panel visibility flags.
        let chromeVisible = true;
        let highscoreOpen = false;
        let leaderboardOpen = false;

        this.deps.input.handleKey('KeyH', () => {
            chromeVisible = !chromeVisible;
            this.deps.ui.setVisible(chromeVisible);
        });
        this.deps.input.handleKey('KeyU', () => {
            highscoreOpen = !highscoreOpen;
            this.deps.ui.setHighscoreOpen(highscoreOpen);
        });
        this.deps.input.handleKey('KeyL', () => {
            leaderboardOpen = !leaderboardOpen;
            this.deps.ui.setLeaderboardOpen(leaderboardOpen);
        });
        this.deps.input.handleKey('KeyC', () => this.deps.onToggleCheckpoints());
        this.deps.input.handleKey('KeyT', () => {
            this.deps.events.emit('ui:openTrackManager' as any, { source: 'keyboard' } as any);
        });
        // In the editor P is the pen tool. It used to ALSO leave the editor,
        // so picking the pen threw the creator back into the game.
        this.deps.input.handleKeyP(() => {
            if (this.deps.isBuildMode()) return;
            this.deps.onTogglePlayMode();
        });
        this.deps.input.handleKey('KeyN', () => this.deps.onCreateTrackFromBestLap());
        // E23.2 — best-lap ghost toggle; persists to localStorage so the
        // choice survives reloads (default ON unless ?noghost=1 in URL).
        this.deps.input.handleKey('KeyG', () => {
            const gc = this.deps.getGhostController();
            if (!gc) return;
            const next = !gc.isEnabled();
            gc.setEnabled(next);
            persistGhostVisible(next);
        });
    }
}
