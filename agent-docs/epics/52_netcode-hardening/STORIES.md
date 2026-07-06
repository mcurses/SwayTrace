# E52 — Netcode hardening

**Goal:** the multiplayer layer becomes reliable enough for strangers from a forum post: a
permanent two-client regression harness, automatic reconnection, room events pushed over the
websocket instead of 5 s polling, tuned remote-car latency, and a crash hunt over the
join/leave/track-switch paths. This is the foundation epic for the playtest batch (E52–E58).

## Current state (from 2026-07-04 architecture map)

- `server.ts:79–215` — ws message handler; clients drive cadence (~30 Hz), server stamps
  `tServerMs` + `seq`, re-broadcasts filtered by `roomId` (WeakMap per connection).
- `src/components/ServerConnection/ServerConnection.ts` — ws transport; **no reconnect**: on
  close it fires `onDisconnect` and stays dead until page reload.
- `src/net/NetworkController.ts:14` — `REMOTE_INTERPOLATION_DELAY_MS = 100` fixed; plus ≤150 ms
  extrapolation cap in `src/net/Interpolator.ts` (cubic Hermite + slerp).
- `src/net/RoomController.ts` (E31.4) — polls `GET /rooms/:id` every 5 s for track changes +
  host-left detection.
- `src/players/PlayerManager.ts:16` — `STALE_REMOTE_MS = 3000` prune.
- Existing probes: `16-multiplayer-loop.mjs` (two pages, 5 assertions), `19-rooms.mjs` (room
  CRUD + broadcast filter). Both drive two tabs but neither measures latency, effect parity,
  nor survives-a-disconnect.
- Fixed history: P094 (same-room players invisible — track filter), P115 (iOS join crash —
  unchecked join return + no reentrancy guard). Both have the pattern "error path silently
  swallowed"; the crash hunt should look for siblings.

## Approach

Probe first (it is the regression gate for everything after), then reconnect, then push,
then tuning — each story lands with the probe extended to cover it.

## Findings Reference

- `agent-docs/findings/state-contract.md` — GameState is sole writer of session-shaped data.
- `agent-docs/findings/test-baseline.md` — baseline failures (only NEW failures count).
- `scripts/probes/16-multiplayer-loop.mjs`, `19-rooms.mjs` — starting points for probe 34.

## Non-Goals

- Server-authoritative physics / anti-cheat (E04, still deferred).
- Race lifecycle (E53), room settings (E54).
- Switching transports (WebRTC/UDP) or frameworks (Colyseus decision: keep own server).

## Stories

### S52.1 — Probe 34: two-client multiplayer harness

**ACs:**
- [x] `scripts/probes/34-two-client-mp.mjs`: two browser contexts, host + join one room,
  asserts: (a) N1 mutual visibility within 2 s (condition-polled); (b) N2 effect parity —
  `queueTestSparkBurst` on A moves B's `remoteBurstsReceived` counter (own echo excluded);
  (c) N3 perceived remote delay (serverNow − sampledTimeMs via `DelayStats`, p90) written to
  checklist.json, asserted < 250 ms (measured p90 = 100 ms both directions).
  NOTE deviation from scaffold: probe runs against the harness's shared servers (the harness
  reuses :9000/:3000 — a probe-owned throwaway instance would not be reachable by the client's
  hostname-based ws URL resolution). Drop drills are client-side instead (S52.2).
- [x] Green twice consecutively; condition-polls used for visibility + burst arrival.
- [x] `build`/`typecheck`/`jest` at baseline (568 pass + 3 pre-existing Score failures);
  lint: fixed 2 PRE-EXISTING errors (eslint-disable for uninstalled react-hooks plugin) in a
  separate commit → 0 errors.

### S52.2 — Auto-reconnect with session resume

**ACs:**
- [x] `ServerConnection` reconnects on unintentional close: exponential backoff (1 s → 2 s →
  4 s → … cap 30 s, ±20% jitter via `ReconnectPolicy`), infinite retries, `dispose()` does not
  retry. `NetworkController.stop()` now actually disposes (was an E04 stub).
- [x] Context re-announce is automatic (roomId/trackId/carType ride every PlayerState; server
  re-learns roomIdByWs from the first post-reconnect message). Server grace: the room seat is
  never dropped on ws close (RoomStore is REST-keyed) — better than the scaffolded 60 s window;
  verified by probe N4 (roomId identical across the drop).
- [x] `ConnectionStatus` indicator in the TC slot (desktop + mobile), driven by
  network:reconnecting/reconnected bus events; hidden when connected.
- [x] Probe 34 N4: `forceDropConnection()` (client-side drop — harness shares the server, see
  S52.1 note) → disconnect observed, auto-reconnect < 5 s (first retry ≤ 1.2 s), seat kept,
  B sees A again. 4/4 green twice, no page reload.
- [x] 9 unit tests (backoff schedule incl. jitter/cap/reset + transport lifecycle with fake
  timers + mock WebSocket). Resume-announce payload needs no test — no new payload exists
  (context piggybacks on the existing encode path, asserted end-to-end by N4).

### S52.3 — Room events pushed over the websocket

**ACs:**
- [x] Server pushes room-state changes (track-changed, room-closed/host-left, member-joined/
  -left; settings-changed type reserved for E54) as JSON TEXT frames on the existing ws
  (binary protobuf stream untouched — pre-E52 clients dropped text frames, so it's additive).
  sessionId→socket map learned from the `?session=` connect query. Poll slowed to a 30 s
  backstop.
- [x] Client reacts to a pushed track change ≤ 1 s — probe N6 asserts reaction (RoomController
  state) ≤ 1 s with a separate 10 s budget for the actual track load.
- [x] Member join/leave → mp:roomNotice toasts, no polling (probe N5 asserts the joined-toast
  DOM on the host).
- [x] parseRoomEventText (3 tests) + RoomController.applyPushedEvent (6 tests); probe 34 6/6
  twice, probes 16 (5/5) + 19 (4/4) green; jest 586 pass.
- [x] BONUS (found during S52.3): unified the ws identity onto the per-tab E28 sessionId —
  the old localStorage ws id was shared across tabs (two tabs = same PlayerState.id + same
  "private" temp roomId → they saw each other and overwrote each other's remote entry).

### S52.4 — Remote-car latency tuning

**ACs:**
- [x] Interpolation delay adaptive: clamp(2× p90 inter-snapshot gap, 60 ms, 200 ms), 120-gap
  window, sender-clock gaps, default 100 ms below 5 samples; exposed via
  `getNetDiag().interpDelayMs` + `interpDebug` (cadence view).
- [x] No teleports under jitter: probe N8 — 80 ms simulated jitter while the peer DRIVES
  (ArrowUp held): delay adapts 102 → 198 ms, max per-frame remote jump 9.1 world units.
- [x] AC reframed (honest): "delay drops below 100 on localhost" doesn't hold in the harness —
  CPU contention caps the send cadence at ~20 Hz (p90 gap ≈ 51 ms) → adaptive delay 102 ms,
  i.e. the fixed value was already right FOR THAT CADENCE. N7 asserts the machine-independent
  contract instead: delay == clamp(2×p90 measured gap). On a true 30 Hz cadence the same rule
  yields 66 ms (unit-tested). Values recorded in probe checklist + NOTES.
- [x] 7 unit tests for the pure math (incl. clamps, jitter tail, debugSnapshot); 8/8 probe
  twice; jest 595 pass; lint 0 errors.

### S52.5 — Crash hunt: join/leave/track-switch fuzz

**ACs:**
- [x] Probe 34 N9: 20 seeded-random cycles (mulberry32; seed + op log in checklist.json for
  repro; FUZZ_SEED env override) of B-leave-rejoin / host-cycle / track-switch / force-drop /
  burst; pageerror + console.error captured per page, allowlist = resource-404s only; asserts
  zero errors AND full recovery (both connected, same room). Green 2× at 20 cycles (+3× at 12
  during development — ~76 clean cycles total).
- [x] Bugs surfaced by the wider E52 work were fixed where found (stale-server gotcha →
  documented + E58 ops item; sender-clock jitter blindness → fixed in the S52.4 amend; two-tab
  identity collision → fixed in S52.3). The fuzz itself surfaced no additional crashes.
- [x] Full jest 595 pass + 3 baseline; probes 16/19/34 green; lint 0 errors.
