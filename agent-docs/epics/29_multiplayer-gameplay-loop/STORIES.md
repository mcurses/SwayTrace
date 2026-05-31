# Epic 29 — multiplayer gameplay loop

**Goal.** Two real humans, two URLs, one race. They see each other on the
same track with the right car sprites, know who finished the lap first,
can compete for top spots on a per-track leaderboard, and don't get
phantom-haunted by stale player ghosts.

## Audit-driven scope (from sanity-check Step 3)

Findings from the deep sync audit:
- **No `trackId` on the wire** → players on different tracks see each
  other as phantoms sliding through wrong geometry (`server.ts:117-130`,
  `src/assets/player.proto:64-77`)
- **No `carType` on the wire** → every remote is the default car sprite
  regardless of what they actually selected (`PlayerManager.ts:75-79`)
- **No lap-finish broadcast** → "who won?" is each-client-believes-its-own
  answer; client-local `LapCounter` runs against the local wall clock
- **No `boosting` flag** → opponent accelerates from a pickup with no
  visual; remote can't render boost particles
- **No `/leaderboard/:trackId`** → server stores per-session best laps but
  never aggregates across sessions; there's no shared leaderboard query
- **Disconnect leaves remote in the player map** → onRemove fires but
  the toast / cleanup signal is missing (trails baked into the canvas
  are an acknowledged limitation — call it out in NOTES, don't try to
  remove pixels from the TiledCanvas in this epic)

## Out of scope (deliberate)

- Server-authoritative lap validation (each client still owns its
  LapCounter; the server only broadcasts the finish events)
- Per-player ghost racing (cross-player ghost download from leaderboard)
  — leaderboard endpoint sets the foundation, GhostController extension
  is its own epic
- Live track-edit broadcast (separate epic, see audit E7)
- Trail cleanup after disconnect (pixels are baked; would need a
  per-layer canvas re-render that's outside this scope)
- Multiplayer rooms / matchmaking (everyone on the same WS server is
  a "room"; `trackId` filtering is what splits sessions)

---

## S29.1 — `trackId` in PlayerState, filter remote cars

Add `trackId` to the `PlayerState` proto. Client fills it from
`session.trackName` on every message. `PlayerManager.onNetworkSnapshot`
skips snapshots whose `trackId` doesn't match the local player's track.
Phantom cars from a player on a different URL disappear.

### Acceptance
- [ ] `PlayerState.trackId` field added to `src/assets/player.proto`.
- [ ] Client populates `trackId` on every outbound `sendInput`.
- [ ] `PlayerManager.onNetworkSnapshot` ignores snapshots where
      `snapshot.trackId !== localPlayer.trackName` (when local trackName
      is known).
- [ ] Existing tests pass; no test regression.

---

## S29.2 — `carType` in PlayerState, remote sprite render

Add `carType` to `PlayerState`. Client sends own carType. Remote player
construction in `PlayerManager.onNetworkSnapshot` uses
`CarData.getByName(snapshot.carType)` instead of hardcoded
`CarData.types[0]`.

### Acceptance
- [ ] `PlayerState.carType` field added to proto.
- [ ] Client sends own carType on every message.
- [ ] New remote players initialize with the right car type.
- [ ] When a remote switches car mid-session, the next snapshot updates
      their car type live.

---

## S29.3 — lap-finish broadcast event + toast

Add `LapFinish` repeated field to `PlayerState` (server attaches per-tick
queue, mirrors collectibleBursts pattern). When a client completes a lap,
it includes the finish event in its next `sendInput`. Server queues +
re-broadcasts so every other client sees the event. UI shows a short
toast: "Bob finished lap 1 in 1:23.45".

### Acceptance
- [ ] `LapFinish` message with `playerId, name, trackId, lapMs,
      lapNumber, finishTimeServerMs` added to proto.
- [ ] `PlayerState.repeated LapFinish lapFinishes` field added.
- [ ] Client packs a `LapFinish` event when `updateLapTiming` returns
      `lapCompleted: true`; cleared after send.
- [ ] Server appends pending finish events to the broadcast (mirrors the
      collectibleBursts queue at `server.ts:118-125`).
- [ ] Client filters incoming finish events by `trackId === current`,
      emits `session:lapFinishRemote` event with the formatted message.
- [ ] UI listens and shows a 4s toast.

---

## S29.4 — boost broadcast

Add `boosting: bool` + `boostMsRemaining: uint32` to `PlayerState`.
Client sets `boosting=true` for the duration of an active boost
(triggered by `Game.applyBoostImpulse`); remote players render boost
trail / particles when the flag is true.

### Acceptance
- [ ] `PlayerState.boosting` + `boostMsRemaining` fields added.
- [ ] Client sets `boosting=true` when `applyBoostImpulse` fires and
      counts down for the boost duration.
- [ ] `PlayerManager.onNetworkSnapshot` writes `boosting` onto the
      remote `Player` so the renderer can react.
- [ ] At least one visual cue (e.g., colored exhaust particle, brighter
      trail tint) fires for remote cars when `boosting=true`.

---

## S29.5 — leaderboard endpoint + UI

Server adds `GET /leaderboard/:trackId` returning the top N (default 10)
`best_laps` rows for that track, joined with the session's `name` for
display. UI fetches on track load, displays a sorted list (rank, name,
ms). Refresh every 30s in case someone sets a new PB while you're
sitting on the track.

### Acceptance
- [ ] `SessionStore.topLapsForTrack(trackId, limit)` returns
      `[{playerName, bestMs, sessionId, updatedAt}]`.
- [ ] `GET /leaderboard/:trackId` endpoint returns the JSON list.
- [ ] `SessionClient.fetchLeaderboard(trackId)` wraps the call.
- [ ] UI component renders the top 10 with rank/name/ms columns.
- [ ] Refresh fires on track-load + every 30s while the leaderboard is
      visible.
- [ ] Jest tests cover `topLapsForTrack` including ordering + limit.

---

## S29.6 — multiplayer integration probe

New probe `16-multiplayer-loop.mjs`: spawns TWO Playwright pages
(simulates two browsers connected to the same server), loads the same
fixture in both, and asserts:
1. Each page sees the other as a remote player.
2. Switching player 2 to a different track removes player 2 from
   player 1's view (trackId filter).
3. Player 2's car type setting is reflected in player 1's remote render.
4. Player 1 finishes a synthetic lap → player 2 receives the
   lap-finish event.
5. Leaderboard endpoint returns both players' best laps for the track.

### Acceptance
- [ ] `scripts/probes/16-multiplayer-loop.mjs` added.
- [ ] Probe spawns 2 contexts/pages via Playwright.
- [ ] 5/5 assertions pass against a real server.
- [ ] Before/after screenshots saved under
      `agent-docs/visual-probes/multiplayer-loop/`.

---

## Done-when

All ACs across S29.1–S29.6 checked. `/self-rate` ≥ 3 across every
dimension. Manual smoke: open two tabs in the same browser, load the
same track in both, watch both cars race; switch tracks in tab 2 and
confirm the other car vanishes from tab 1.
