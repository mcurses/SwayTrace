import React from 'react';
import { MountDeps } from './mount';
import HighscorePanel from './components/HighscorePanel';
import BestLapDisplay from './components/BestLapDisplay';
import MultiplayerToasts from './components/MultiplayerToasts';
import LeaderboardPanel from './components/LeaderboardPanel';
import SessionPanel from './components/SessionPanel';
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

  const handleNameChange = (e: React.FormEvent<HTMLInputElement>) => {
    const target = e.target as HTMLInputElement;
    const value = target.value.slice(0, 8);
    props.actions.setPlayerName(value);
  };

  const handleCarChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const target = e.target as HTMLSelectElement;
    props.actions.setCarType(target.value);
  };

  const handleTrackChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const target = e.target as HTMLSelectElement;
    props.actions.loadTrack(target.value);
  };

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
            player controls row via flex-column order. */}
        <div id="debug-hud-host" />
        {chromeVisible && (
      <div style={{
        background: 'rgba(0, 0, 0, 0.3)',
        color: '#e0e0e0',
        padding: '8px 12px',
        borderRadius: '6px',
        font: '12px monospace',
        display: 'flex',
        gap: '8px'
      }}>
      <input
        type="text"
        value={props.session.playerName}
        placeholder="Player name"
        maxLength={8}
        onInput={handleNameChange}
        style={{
          background: 'rgba(20, 20, 20, 0.8)',
          border: '1px solid rgba(255, 255, 255, 0.2)',
          borderRadius: '4px',
          color: '#e0e0e0',
          padding: '4px 8px',
          fontSize: '12px',
          fontFamily: 'monospace'
        }}
      />
      
      <select
        value={props.session.carType}
        onChange={handleCarChange}
        style={{
          background: 'rgba(20, 20, 20, 0.8)',
          border: '1px solid rgba(255, 255, 255, 0.2)',
          borderRadius: '4px',
          color: '#e0e0e0',
          padding: '4px 8px',
          fontSize: '12px',
          fontFamily: 'monospace'
        }}
      >
        {props.carTypes.map(carType => (
          <option key={carType} value={carType}>
            {carType}
          </option>
        ))}
      </select>
      
      <select
        value={props.session.trackName}
        onChange={handleTrackChange}
        style={{
          background: 'rgba(20, 20, 20, 0.8)',
          border: '1px solid rgba(255, 255, 255, 0.2)',
          borderRadius: '4px',
          color: '#e0e0e0',
          padding: '4px 8px',
          fontSize: '12px',
          fontFamily: 'monospace'
        }}
      >
        {props.tracks.map(track => (
          <option key={track.value} value={track.value}>
            {track.label}
          </option>
        ))}
      </select>
      
      <button
        onClick={props.actions.toggleEditor}
        style={{
          background: 'rgba(0, 120, 255, 0.8)',
          border: '1px solid rgba(0, 120, 255, 1)',
          borderRadius: '4px',
          color: 'white',
          padding: '4px 8px',
          fontSize: '12px',
          fontFamily: 'monospace',
          cursor: 'pointer'
        }}
      >
        Editor
      </button>
      </div>
        )}
      </PanelSlot>
    </>
  );
}
