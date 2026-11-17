import React, { useState, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { MantineProvider } from '@mantine/core';
import AppUI from './AppUI';
import MainMenu from './MainMenu';
import TouchControls from './components/TouchControls';
import PortraitHint from './components/PortraitHint';
import ControlsCard from './components/ControlsCard';
import Session from '../components/Session/Session';
import { GameEventBus } from '../runtime/events/GameEvents';
import type { TrackBundle } from '../editor/EditorState';
import { isTouchDevice } from '../runtime/MobileEnv';
import { enterImmersive } from '../runtime/touch/enterImmersive';
import { InputController } from '../InputController';
import { appTheme } from './theme';
import '@mantine/core/styles.css';
import 'mantine-datatable/styles.css';

export type MountDeps = {
  session: Session;
  carTypes: string[];
  tracks: { value: string; label: string }[];
  actions: {
    setPlayerName(name: string): void;
    setCarType(name: string): void;
    loadTrack(name: string): void;
    toggleEditor(): void;
    // E63.2 — a draft (new track, copy of a built-in) opens unsaved.
    openEditor(target?: string | { draft: TrackBundle } | { publish: string }): void;
  };
  scores: Array<{ name: string; best: number; current: number; multiplier: number }>;
  hud: {
    boost: { charge: number; max: number; active: boolean };
    lap: { best: number | null; last: number | null; current: number | null; ghostDelta?: number | null };
  };
  events: GameEventBus;
  /** E31.5 — wired through so SessionPanel can call host/join/leave. */
  roomController?: import('../net/RoomController').RoomController | null;
  /** E31.5 — wired through so SessionPanel can refresh the public-room list. */
  sessionClient?: import('../net/SessionClient').SessionClient | null;
  /** P094 — host flow publishes local-only tracks before createRoom. */
  publishCurrentTrackIfLocal?: () => Promise<string>;
  /** E61.5 — the current track when it only exists in this browser. */
  localTrackToPublish?: () => { name: string } | null;
  /** E42.3 — touch joystick / buttons push analog actions into the
      input controller; mount only on coarse-pointer devices. */
  inputController?: InputController | null;
  /** E53.3 — clock-derived race view for the RaceHUD (polled ~100 ms). */
  getRaceView?: () => import('./components/RaceHUD').RaceView;
  /** E53.3 — own player id for the standings/results highlight. */
  localPlayerId?: string;
};

function UIRoot(props: MountDeps & {
  visible: boolean;
  highscoreOpen: boolean;
  leaderboardOpen: boolean;
  currentScores: Array<{ name: string; best: number; current: number; multiplier: number }>;
  currentHUD: { boost: { charge: number; max: number; active: boolean }; lap: { best: number | null; last: number | null; current: number | null; ghostDelta?: number | null } };
}) {
  // E57 — MainMenu owns its own open/tab state (driven by ui:openMenu /
  // ui:openTrackManager events), replacing the old isTrackMgrOpen here.
  const carPolicy = (props as any).roomController?.room?.settings?.carPolicy ?? 'any';
  const lockedCar = typeof carPolicy === 'string' && carPolicy.startsWith('fixed:')
    ? carPolicy.slice('fixed:'.length)
    : null;

  return (
    // P071 — defaultColorScheme="dark" so Mantine's body-background CSS
    // variable resolves to a dark colour instead of white. Was painting
    // a white border around the canvas (Mantine's @mantine/core/styles.css
    // overrides the inline `body { background: black }` in index.html).
    // P114 — switched to forceColorScheme so portal-mounted popovers /
    // modals also pick up the dark scheme. With just defaultColorScheme
    // the portaled children rendered with a white surface that covered
    // the game whenever a popover opened on mobile.
    <MantineProvider theme={appTheme} forceColorScheme="dark">
      <div style={{ pointerEvents: 'none' }}>
        <AppUI {...props} scores={props.currentScores} hud={props.currentHUD} />
      </div>

      <div style={{ pointerEvents: 'auto' }}>
        <MainMenu {...props} lockedCar={lockedCar} />
      </div>
      {/* E42.3 — touch overlay above everything else, transparent
          where there's no widget so it doesn't block menu taps.
          onFirstTouch fires fullscreen + landscape lock (S42.6). */}
      {props.inputController && isTouchDevice() && (
        <TouchControls
          inputController={props.inputController}
          onFirstTouch={enterImmersive}
        />
      )}
      <ControlsCard events={props.events} device={isTouchDevice() ? 'touch' : 'keyboard'} />
      <PortraitHint enabled={isTouchDevice()} />
    </MantineProvider>
  );
}

export interface MountedUI {
  setVisible(v: boolean): void;
  setHighscoreOpen(v: boolean): void;
  setLeaderboardOpen(v: boolean): void;
  updateScores(scores: Array<{ name: string; best: number; current: number; multiplier: number }>): void;
  updateHUD(hud: { boost: { charge: number; max: number; active: boolean }; lap: { best: number | null; last: number | null; current: number | null; ghostDelta?: number | null } }): void;
  openTrackManager(): void;
}

export function mountUI(deps: MountDeps): MountedUI {
  const container = document.getElementById('ui-root');
  if (!container) {
    throw new Error('UI root container not found');
  }

  const root = createRoot(container);

  // E33.4 — three independent visibility flags replace the single
  // chromeVisible toggle. `visible` is the master chrome flag for
  // SessionPanel + the player-controls icon (default true now that
  // those are small). `highscoreOpen` / `leaderboardOpen` are opt-in
  // panels (default false) toggled by U / L hotkeys.
  let visible = true;
  let highscoreOpen = false;
  let leaderboardOpen = false;
  let currentScores = deps.scores || [];
  let currentHUD = deps.hud || {
    boost: { charge: 0, max: 1, active: false },
    lap: { best: null, last: null, current: null }
  };

  const renderApp = () => {
    root.render(
      <UIRoot
        {...deps}
        visible={visible}
        highscoreOpen={highscoreOpen}
        leaderboardOpen={leaderboardOpen}
        currentScores={currentScores}
        currentHUD={currentHUD}
      />
    );
  };

  renderApp();

  return {
    setVisible(v: boolean) {
      visible = v;
      renderApp();
    },
    setHighscoreOpen(v: boolean) {
      highscoreOpen = v;
      renderApp();
    },
    setLeaderboardOpen(v: boolean) {
      leaderboardOpen = v;
      renderApp();
    },
    updateScores(scores: Array<{ name: string; best: number; current: number; multiplier: number }>) {
      currentScores = scores;
      renderApp();
    },
    updateHUD(hud: { boost: { charge: number; max: number; active: boolean }; lap: { best: number | null; last: number | null; current: number | null; ghostDelta?: number | null } }) {
      currentHUD = hud;
      renderApp();
    },
    openTrackManager() {
      deps.events.emit('ui:openTrackManager');
    }
  };
}
