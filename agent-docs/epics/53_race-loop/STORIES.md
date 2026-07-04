# E53 — Race loop (Trackmania-Nations-style time attack)

**Goal:** rooms get a real game loop: lobby → synced countdown → timed race (host-configurable,
default 3 min) → results ranked by best lap this race → back to lobby. Everyone spawns at the
start line simultaneously; during the race a live standings view shows each player's best lap
so far. Pure time attack — no collisions, no positional racing.

## Current state

- No race lifecycle at all: players join/leave mid-drive, lap-finish toasts fire (E29.3),
  per-track all-time leaderboard exists (`/leaderboard/:trackId`), but nothing starts or ends.
- `src/components/LapCounter/LapCounter.ts` — lap detection (checkpoints, debounce, min lap
  time) works and is the timing source of truth on the client.
- Server clock is authoritative-ish already: `tServerMs` stamping + `ServerTimeSync` EMA offset
  on the client (used for the day cycle, P089) — reuse for the synced countdown.
- Rooms: in-memory `src/server/roomStore.ts`; E52.3 gives us ws-pushed room events to ride on.

## Approach

Race state lives server-side per room as a small pure state machine (unit-testable, no I/O),
driven by host commands + wall clock. Clients receive phase transitions via the E52.3 push
channel and render countdown/clock/results locally using the synced server time. Lap finishes
during `racing` are collected per room (client-reported, server-stamped — consistent with the
existing authority model) and the results ranking is computed server-side.

## Findings Reference

- `src/server/roomStore.ts`, `server.ts` lap-finish drain (~line 105–215).
- `src/net/ServerTimeSync.ts` — server-clock offset.
- `src/players/PlayerManager.ts` — spawn/reset path; `TrackLifecycle.loadTrack` spawns at
  finish line already.
- `scripts/probes/34-two-client-mp.mjs` (E52) — harness to extend.

## Non-Goals

- Collision between cars, positional/checkpoint racing, spectator mode.
- Persistent race history / seasons (all-time leaderboard already exists).
- Matchmaking (deliberately cut — room browser beats a matchmaker at playtest scale).

## Stories

### S53.1 — Server race state machine (pure module)

**ACs:**
- [ ] New pure module `src/server/raceMachine.ts`: phases `lobby → countdown(5 s) →
  racing(durationMs) → results(15 s) → lobby`; inputs: host `startRace`, host `abortRace`,
  `tick(nowMs)`, lap-finish records; outputs: phase + phase deadline timestamps + per-player
  best-lap-this-race table. No I/O, no Date.now() inside (clock injected).
- [ ] Config: `durationMs` (default 180 000, min 60 s, max 10 min) read from the room record
  (field exists now; host-editable UI arrives in E54).
- [ ] Edge cases unit-tested: lap finished exactly at time-up counts if started before deadline
  crossing? (decide + test: lap COUNTS if the finish event's server stamp ≤ deadline);
  player joins mid-race (allowed, races immediately); player leaves mid-race (kept in results,
  marked left); zero finishers (results show "no laps").
- [ ] ≥ 10 unit tests, all green; build/typecheck/lint clean.

### S53.2 — Wire-up: room race state on the server + client RaceController

**ACs:**
- [ ] Server ties a `raceMachine` instance to each room; host command arrives via REST or ws
  message; phase transitions + snapshots broadcast to room members over the E52.3 push channel;
  in-race lap finishes routed into the machine (server-stamped).
- [ ] New `src/net/RaceController.ts` on the client: consumes phase pushes, exposes race state
  to UI/game; on `countdown` → all local players respawn at the start line with input frozen;
  at `racing` start (synced via ServerTimeSync, ±150 ms across clients) input unfreezes.
- [ ] Temp sessions (not in a room) are unaffected — free drive stays the default experience.
- [ ] Unit tests: message decode → controller state; freeze/unfreeze gating.

### S53.3 — In-race HUD: countdown, race clock, live standings

**ACs:**
- [ ] Countdown overlay (3-2-1-GO, big and center, driven off synced deadline — no drift).
- [ ] Race clock (remaining m:ss) shown while racing; turns red < 30 s.
- [ ] Live standings panel (slot-mounted like LeaderboardPanel): players ranked by best lap
  this race, "—" for no lap yet; updates on lap-finish pushes.
- [ ] All three appear only in a room with an active race phase; free drive HUD unchanged.

### S53.4 — Results screen + return to lobby

**ACs:**
- [ ] At time-up: results overlay ranked by best lap this race (name, car, best lap, laps
  driven), own row highlighted, "left" players greyed; auto-dismiss when the machine returns
  to lobby (15 s) or on click.
- [ ] Best laps set during a race still feed the all-time per-track leaderboard (existing
  `/session/:id/best-lap` path unchanged).
- [ ] Host sees a "Start race" affordance in lobby phase (minimal placement now; E54/E57 will
  re-home it); non-hosts see "waiting for host".

### S53.5 — Probe 35: two-client race integration

**ACs:**
- [ ] `scripts/probes/35-race-loop.mjs` (extends the probe-34 harness): host + joiner, host
  starts a short race (probe overrides duration ≤ 20 s), asserts: countdown visible on both
  within tolerance; input frozen during countdown (car doesn't move); both clients' lap
  finishes appear in standings; at time-up both render the SAME ranking; machine returns to
  lobby.
- [ ] Probe green twice consecutively; full suite + jest no new failures vs baseline.
