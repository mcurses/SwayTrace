import React from 'react';
import { MountDeps } from './mount';
import HighscorePanel from './components/HighscorePanel';
import BestLapDisplay from './components/BestLapDisplay';
import MultiplayerToasts from './components/MultiplayerToasts';
import ConnectionStatus from './components/ConnectionStatus';
import RaceHUD from './components/RaceHUD';
import LeaderboardPanel from './components/LeaderboardPanel';
import SessionPanel from './components/SessionPanel';
import PlayerControlsButton from './components/PlayerControlsButton';
import MobileMenu from './components/MobileMenu';
import { PanelSlot } from './PanelSlot';
import { isTouchDevice } from '../runtime/MobileEnv';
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

  // E42.4 — on touch devices the SessionPanel + Leaderboard +
  // PlayerControlsButton + (when open) HighscorePanel move into the
  // bottom drawer behind a hamburger toggle, freeing the top-left
  // / top-right corners. BestLapDisplay + MultiplayerToasts stay
  // always-on at top-center. MiniMap is re-anchored in Game.ts.
  // E55.1 — the room's fixed-car policy locks the car select.
  const carPolicy = (props as any).roomController?.room?.settings?.carPolicy ?? 'any';
  const lockedCar = typeof carPolicy === 'string' && carPolicy.startsWith('fixed:')
    ? carPolicy.slice('fixed:'.length)
    : null;

  // E53.3 — self-positioned (fixed) race HUD, shared by both layouts.
  const raceHud = (
    <RaceHUD
      events={props.events as any}
      getRaceView={(props as any).getRaceView}
      localPlayerId={(props as any).localPlayerId ?? ''}
      lockedCar={lockedCar}
    />
  );

  if (isTouchDevice()) {
    return (
      <>
        {raceHud}
        <PanelSlot anchor="TC">
          <BestLapDisplay
            bestLapMs={props.hud.lap?.best ?? null}
            ghostDeltaMs={props.hud.lap?.ghostDelta ?? null}
          />
          <MultiplayerToasts events={props.events as any} />
          <ConnectionStatus events={props.events as any} />
        </PanelSlot>
        <MobileMenu>
          <SessionPanel
            controller={(props as any).roomController ?? null}
            client={(props as any).sessionClient ?? null}
            visible={true}
            currentTrackName={props.session?.trackName}
            publishCurrentTrackIfLocal={(props as any).publishCurrentTrackIfLocal}
          carTypes={props.carTypes}
          events={props.events as any}
          />
          <LeaderboardPanel trackName={props.session.trackName} visible={true} />
          {highscoreOpen && <HighscorePanel scores={props.scores} lap={props.hud.lap} />}
          <PlayerControlsButton
            session={props.session}
            carTypes={props.carTypes}
            tracks={props.tracks}
            actions={props.actions}
            lockedCar={lockedCar}
          />
        </MobileMenu>
      </>
    );
  }

  return (
    <>
      {raceHud}
      <PanelSlot anchor="TL">
        <SessionPanel
          controller={(props as any).roomController ?? null}
          client={(props as any).sessionClient ?? null}
          visible={chromeVisible}
          currentTrackName={props.session?.trackName}
          publishCurrentTrackIfLocal={(props as any).publishCurrentTrackIfLocal}
          carTypes={props.carTypes}
          events={props.events as any}
        />
      </PanelSlot>
      <PanelSlot anchor="TC">
        <MultiplayerToasts events={props.events as any} />
        <ConnectionStatus events={props.events as any} />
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
            lockedCar={lockedCar}
          />
        )}
      </PanelSlot>
    </>
  );
}
