import React, { useState, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { MantineProvider } from '@mantine/core';
import AppUI from './AppUI';
import TrackManagerOverlay from './TrackManagerOverlay';
import Session from '../components/Session/Session';
import { GameEventBus } from '../runtime/events/GameEvents';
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
    openEditor(trackId?: string): void;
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
};

function UIRoot(props: MountDeps & {
  visible: boolean;
  currentScores: Array<{ name: string; best: number; current: number; multiplier: number }>;
  currentHUD: { boost: { charge: number; max: number; active: boolean }; lap: { best: number | null; last: number | null; current: number | null; ghostDelta?: number | null } };
}) {
  const [isTrackMgrOpen, setTrackMgrOpen] = useState(false);

  useEffect(() => {
    const offOpen = props.events.on('ui:openTrackManager', () => setTrackMgrOpen(true));
    const offClose = props.events.on('ui:closeTrackManager', () => setTrackMgrOpen(false));

    return () => {
      offOpen();
      offClose();
    };
  }, [props.events]);

  return (
    // P071 — defaultColorScheme="dark" so Mantine's body-background CSS
    // variable resolves to a dark colour instead of white. Was painting
    // a white border around the canvas (Mantine's @mantine/core/styles.css
    // overrides the inline `body { background: black }` in index.html).
    <MantineProvider defaultColorScheme="dark">
      <div style={{ pointerEvents: 'none' }}>
        <AppUI {...props} scores={props.currentScores} hud={props.currentHUD} />
      </div>

      <div style={{ pointerEvents: 'auto' }}>
        <TrackManagerOverlay
          isOpen={isTrackMgrOpen}
          onClose={() => setTrackMgrOpen(false)}
          currentTrack={props.session.trackName}
          actions={{
            loadTrack: props.actions.loadTrack,
            openEditor: (trackId?: string) => {
              props.actions.openEditor(trackId);
              setTrackMgrOpen(false);
            }
          }}
        />
      </div>
    </MantineProvider>
  );
}

export function mountUI(deps: MountDeps): {
  setVisible(v: boolean): void;
  updateScores(scores: Array<{ name: string; best: number; current: number; multiplier: number }>): void;
  updateHUD(hud: { boost: { charge: number; max: number; active: boolean }; lap: { best: number | null; last: number | null; current: number | null; ghostDelta?: number | null } }): void;
  openTrackManager(): void;
} {
  const container = document.getElementById('ui-root');
  if (!container) {
    throw new Error('UI root container not found');
  }

  const root = createRoot(container);

  // P077 — default OFF; the always-on layer (BestLapDisplay + the
  // canvas-side minimap) is enough at game start. User presses U to
  // reveal scoreboard / inputs / editor button.
  let visible = false;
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
        currentScores={currentScores}
        currentHUD={currentHUD}
      />
    );
  };

  // P077 — container stays display:block; AppUI itself gates its
  // togglable parts on the `visible` prop while always-on elements
  // (BestLapDisplay) render unconditionally.
  renderApp();

  return {
    setVisible(v: boolean) {
      visible = v;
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
