import Session from "../../components/Session/Session";
import type { RaceSnapshot } from "../../server/raceMachine";
import { Mode } from "../../mode/ModeManager";
import { TrailStamp } from "../../components/Player/Player";
import { Snapshot } from "../../net/SnapshotBuffer";
import EventBus from "./EventBus";

export interface GameEvents {
  "ui:toggleEditor": void;
  // E57.1 — open THE menu (optionally at a specific tab).
  "ui:openMenu": { tab?: string } | void;
  // E61.2 — reopen the controls card (menu button).
  "ui:showControls": void;
  // E64.4 — the menu opened or closed (the controls card steps aside).
  "ui:menuOpenChanged": { open: boolean };
  // E61.4 — the local player finished a timed lap.
  "lap:finished": { lapMs: number; prevBestMs: number | null };
  "ui:openTrackManager": { trackId?: string; source?: string } | void;
  "ui:closeTrackManager": void;
  "editor:requestTest": void;
  "mode:changed": { mode: Mode };
  "session:updated": { session: Session };
  "session:trackChanged": { trackName: string; session: Session };
  "session:carChanged": { carType: string; session: Session };
  "network:connected": { socketId: string };
  "network:disconnected": void;
  // E52.2 — reconnect lifecycle. `reconnecting` fires when a retry is
  // scheduled; `reconnected` when one succeeds.
  "network:reconnecting": { attempt: number; delayMs: number };
  "network:reconnected": void;
  "network:snapshot": { id: string; snapshot: Snapshot | null; stamps: TrailStamp[] };
  "runtime:error": { message: string; error: unknown };
  // E29.3 — a remote player finished a lap on the local player's track.
  // UI listens to render a transient toast.
  // E52.3 — generic transient room notice ("Alice joined", "host left"…).
  "mp:roomNotice": { text: string };
  // E53.2 — race snapshot updates (phase changes AND standings refreshes).
  "race:updated": { race: RaceSnapshot };
  "mp:remoteLapFinish": {
    playerId: string;
    playerName: string;
    trackId: string;
    lapMs: number;
    lapNumber: number;
    finishServerMs: number;
  };
}

export type GameEventBus = EventBus<GameEvents>;
