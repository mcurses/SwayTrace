import React from 'react';
import { MountDeps } from './mount';
import HighscorePanel from './components/HighscorePanel';
import BestLapDisplay from './components/BestLapDisplay';
import MultiplayerToasts from './components/MultiplayerToasts';
import LeaderboardPanel from './components/LeaderboardPanel';
import SessionPanel from './components/SessionPanel';
import PlayerControlsButton from './components/PlayerControlsButton';
import { PanelSlot } from './PanelSlot';
// P072 — BoostBar removed from the UI (component file kept in case it
// comes back). LapHUD merged into HighscorePanel.
// P076 — BestLapDisplay added as a large always-on best-time readout
// at the bottom centre; HighscorePanel still carries Best/Last/Current
// in the corner table.

interface AppUIProps extends MountDeps {
  visible?: boolean;
  highscoreOpen?: boolean;
  leaderboardOpen?: boolean;
}

export default function AppUI(props: AppUIProps) {
  // E33.4 — each panel has its own visibility flag now:
  //   visible (H key)         → SessionPanel + player-controls icon
  //   highscoreOpen (U key)   → HighscorePanel
  //   leaderboardOpen (L key) → LeaderboardPanel
  // BestLapDisplay + MultiplayerToasts remain always-on.
  const chromeVisible = props.visible !== false;
  const highscoreOpen = props.highscoreOpen === true;
  const leaderboardOpen = props.leaderboardOpen === true;

  return (
    <>
      <PanelSlot anchor="TL">
        <SessionPanel
          controller={(props as any).roomController ?? null}
          client={(props as any).sessionClient ?? null}
          visible={chromeVisible}
          currentTrackName={props.session?.trackName}
          publishCurrentTrackIfLocal={(props as any).publishCurrentTrackIfLocal}
        />
      </PanelSlot>
      <PanelSlot anchor="TC">
        <MultiplayerToasts events={props.events as any} />
      </PanelSlot>
      <PanelSlot anchor="TR">
        {highscoreOpen && <HighscorePanel scores={props.scores} lap={props.hud.lap} />}
        <LeaderboardPanel trackName={props.session.trackName} visible={leaderboardOpen} />
      </PanelSlot>
      <PanelSlot anchor="BC">
        <BestLapDisplay
          bestLapMs={props.hud.lap?.best ?? null}
          ghostDeltaMs={props.hud.lap?.ghostDelta ?? null}
        />
      </PanelSlot>
      <PanelSlot anchor="BR">
        {/* E32.6 — host for the imperative DayCycleHUD (mounted by
            mountDayCycleHUDIfDebug when ?debug=1). Sits ABOVE the
            player controls icon via flex-column order. */}
        <div id="debug-hud-host" />
        {chromeVisible && (
          <PlayerControlsButton
            session={props.session}
            carTypes={props.carTypes}
            tracks={props.tracks}
            actions={props.actions}
          />
        )}
      </PanelSlot>
    </>
  );
}
