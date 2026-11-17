import React from 'react';
import { MountDeps } from './mount';
import HighscorePanel from './components/HighscorePanel';
import BestLapDisplay from './components/BestLapDisplay';
import MultiplayerToasts from './components/MultiplayerToasts';
import ConnectionStatus from './components/ConnectionStatus';
import RaceHUD from './components/RaceHUD';
import LeaderboardPanel from './components/LeaderboardPanel';
import RoomBadge from './components/RoomBadge';
import LapGoal from './components/LapGoal';
import { PanelSlot } from './PanelSlot';
import { isTouchDevice } from '../runtime/MobileEnv';
// E57 — the scattered chrome (standalone SessionPanel popover, gear
// PlayerControlsButton, bespoke MobileMenu drawer, separate track-
// manager modal) is consolidated into MainMenu (mounted in mount.tsx).
// AppUI keeps only the in-game HUD + the corner affordance into the
// menu (RoomBadge / hamburger).

interface AppUIProps extends MountDeps {
  visible?: boolean;
  highscoreOpen?: boolean;
  leaderboardOpen?: boolean;
}

export default function AppUI(props: AppUIProps) {
  // E33.4 — per-panel visibility flags:
  //   visible (H key)         → corner chrome (RoomBadge)
  //   highscoreOpen (U key)   → HighscorePanel
  //   leaderboardOpen (L key) → LeaderboardPanel
  // BestLapDisplay + MultiplayerToasts remain always-on.
  const chromeVisible = props.visible !== false;
  const highscoreOpen = props.highscoreOpen === true;
  const leaderboardOpen = props.leaderboardOpen === true;

  // E55.1 — the room's fixed-car policy (shown by RaceHUD headers).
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

  // E61.4 — solo goal: prompt before the first lap, result after each.
  const racePhase = (props as any).getRaceView?.()?.effectivePhase ?? 'lobby';
  const lapGoal = (
    <LapGoal events={props.events as any} lap={props.hud.lap} racing={racePhase !== 'lobby'}
      compact={isTouchDevice()} />
  );

  if (isTouchDevice()) {
    return (
      <>
        {raceHud}
        {lapGoal}
        <PanelSlot anchor="TL">
          {chromeVisible && (
            <RoomBadge
              controller={(props as any).roomController ?? null}
              events={props.events as any}
            />
          )}
        </PanelSlot>
        <PanelSlot anchor="TC">
          <BestLapDisplay
            bestLapMs={props.hud.lap?.best ?? null}
            ghostDeltaMs={props.hud.lap?.ghostDelta ?? null}
          />
          <MultiplayerToasts events={props.events as any} />
          <ConnectionStatus events={props.events as any} />
        </PanelSlot>
      </>
    );
  }

  return (
    <>
      {raceHud}
      {lapGoal}
      <PanelSlot anchor="TL">
        {chromeVisible && (
          <RoomBadge
            controller={(props as any).roomController ?? null}
            events={props.events as any}
          />
        )}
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
            mountDayCycleHUDIfDebug when ?debug=1). */}
        <div id="debug-hud-host" />
      </PanelSlot>
    </>
  );
}
