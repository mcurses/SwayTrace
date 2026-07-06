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
- [x] `src/server/raceMachine.ts`: lobby → countdown(5 s) → racing(durationMs) → results(15 s)
  → lobby; startRace/abortRace/tick/recordLapFinish/add+removeParticipant; snapshot() with
  sorted standings. No I/O, injected clock (server passes perfHooks.now() — the tServerMs
  clock, so deadlines sync via the existing ServerTimeSync offset; scaffold assumed wall
  clock, corrected at epic-start).
- [x] `durationMs` clamp — DEVIATION: min lowered 60 s → 10 s (still a sane product floor,
  and makes short probe races possible without a test-only bypass). Default 180 s, max 10 min.
  Host passes durationMs on start; the room-settings field arrives in E54.
- [x] Edge cases tested: tie rule (lap counts iff server stamp ≤ racing deadline, even when
  delivered in results phase); mid-race join races immediately; leaver kept + marked left;
  zero finishers; cascade through missed deadlines; standings clear on new race.
- [x] 14 unit tests green; build/typecheck/lint clean.

### S53.2 — Wire-up: room race state on the server + client RaceController

**ACs:**
- [x] Server: raceMachineByRoomId + 250 ms tick (transitions push race-event JSON frames to
  room members), host-only POST /rooms/:id/race/start|abort (403 non-host, 409 while active),
  GET /rooms/:id/race backstop, lap finishes routed into the sender's room machine when the
  lap's trackId matches the room track, join adds mid-race participants, leave/room-close
  cleans up.
- [x] Client: `src/race/RaceController.ts` (placed in src/race/ with the other race modules,
  not src/net/ as scaffolded) — consumes pushes; `effectivePhase(serverNow)` derives GO from
  the synced deadline (no wait for the server push). Countdown → Game.respawnAtStartLine
  (start-checkpoint spawn + zero velocity + lap-counter reset); GameLoopDriver freezes input
  (InputController.setFrozen) while effective phase is countdown; unfreezes at the deadline
  (±ServerTimeSync accuracy, probe-verified within the ±150 ms budget).
- [x] Temp sessions unaffected: controller inert without a race-event for the CURRENT room;
  cleared on leave/room-change.
- [x] 6 RaceController tests + 3 InputController freeze tests + parseRaceEventText coverage.

### S53.3 — In-race HUD: countdown, race clock, live standings

**ACs:**
- [x] Countdown overlay (3-2-1 + GO flash, center, from the synced deadline polled at 100 ms).
- [x] Race clock (m:ss remaining, top-center, red < 30 s).
- [x] Live standings (fixed top-right card — self-positioned rather than slot-mounted so the
  RaceHUD needs no per-slot plumbing; own row highlighted, leavers greyed, "—" for no lap).
- [x] Everything renders only while a race snapshot exists for the current room; free-drive
  HUD unchanged (RaceHUD returns null otherwise).

### S53.4 — Results screen + return to lobby

**ACs:**
- [x] Results overlay at time-up: rank, name, lap count, best lap; own row highlighted;
  leavers greyed "(left)"; click-to-dismiss; auto-clears when the machine returns to lobby.
  (Car-per-row display lands with E55.3, where carType becomes meaningful data.)
- [x] All-time leaderboard path untouched — lap-finish handling in Game/PlayerManager is
  unchanged; the race machine only OBSERVES the same events server-side.
- [x] SessionPanel: host-only "Start race" button (disabled while a race is active), joiners
  see "waiting for the host…"; phase state resets on room leave.

### S53.5 — Probe 35: two-client race integration

**ACs:**
- [x] `scripts/probes/35-race-loop.mjs`: 12 s race; R1 countdown on both < 1.5 s; R2 held
  throttle moves the car 0 units during countdown, > 20 units after GO; R3 both clients' lap
  finishes appear in pushed standings; R4 identical results ranking on both clients (faster
  lap first) + results overlay; R5 back to lobby. Found + fixed: facade hostRoom now seeds
  the room's currentTrackId like the real host flow (empty id made the server reject race
  laps as track mismatches).
- [x] 5/5 green twice consecutively; probes 16/19/34 green; jest 618 pass (+ 3 baseline);
  lint 0 errors.
