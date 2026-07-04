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
- [ ] `scripts/probes/34-two-client-mp.mjs`: boots a throwaway server instance (isolated
  `SWAYTRACE_DATA_DIR`), opens two browser contexts, hosts + joins one room, and asserts:
  (a) mutual visibility — each client renders the other's car within 2 s;
  (b) effect parity — a spark/smoke burst emitted on A is received on B (diag counter);
  (c) perceived remote delay measured (snapshot age at render) and written to the probe
  summary JSON as a tracked metric, asserted < 250 ms on localhost.
- [ ] Probe is deterministic enough to run twice in a row green (no fixed sleeps where a
  condition-poll works).
- [ ] `build`/`typecheck`/`lint`/`jest` at baseline.

### S52.2 — Auto-reconnect with session resume

**ACs:**
- [ ] `ServerConnection` reconnects on unintentional close: exponential backoff (1 s → 2 s →
  4 s → … cap 30 s, with jitter), infinite retries, `dispose()`/intentional close does not retry.
- [ ] On reconnect the client re-announces its context (sessionId, roomId, trackId, carType)
  so the server WeakMap state is rebuilt and room membership resumes without user action;
  server keeps the room seat for a grace window (≥ 60 s) instead of treating close as leave.
- [ ] UI: a small "reconnecting…" indicator while retrying (slot-mounted, no layout collision),
  gone on resume.
- [ ] Probe 34 extended: kill A's socket server-side mid-run → A auto-reconnects, B sees A's
  car again, A kept its room. No page reload.
- [ ] Unit tests for the backoff schedule (fake timers) and resume-announce payload.

### S52.3 — Room events pushed over the websocket

**ACs:**
- [ ] Server pushes room-state changes (track changed, host left, member join/leave, settings
  changed) as a message on the existing ws to affected room members, replacing the 5 s
  `RoomController` poll as the primary mechanism. A slow safety poll (≥ 30 s) may remain as
  backstop.
- [ ] Client reacts to pushed track change ≤ 1 s (probe-asserted; was worst-case 5 s).
- [ ] Join/leave of room members surfaces as the existing MultiplayerToasts without polling.
- [ ] `jest` unit tests for the new message encode/decode path; probe 34/19 green.

### S52.4 — Remote-car latency tuning

**ACs:**
- [ ] Interpolation delay becomes adaptive: derived from the observed per-sender snapshot
  interval + jitter (e.g. clamp(2× p90 inter-snapshot gap, 60 ms, 200 ms)) instead of the fixed
  100 ms; exposed in the diag overlay/counters.
- [ ] No visual regressions: with simulated jitter (probe injects delay variance) remote cars
  don't teleport/rubber-band — asserted via max positional jump per frame in the probe.
- [ ] On localhost the measured perceived delay (S52.1 metric) drops measurably vs the fixed
  100 ms baseline; before/after values recorded in NOTES.md.
- [ ] Unit tests for the adaptive-delay math (pure function).

### S52.5 — Crash hunt: join/leave/track-switch fuzz

**ACs:**
- [ ] Probe 34 gains a fuzz phase: ≥ 20 randomized-order cycles of host/join/leave/switch-track/
  reconnect across both clients; zero uncaught exceptions, unhandled rejections, or error-level
  console lines (allowlist documented if any benign ones exist).
- [ ] Every bug the fuzz surfaces is fixed in this story (or filed as its own story if
  structural — not silently skipped), with a regression assertion added.
- [ ] Full probe suite + jest: no new failures vs baseline.
