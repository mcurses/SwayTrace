# E52 — Notes

## Why

First epic of the playtest-ready multiplayer batch (E52–E58) agreed with the user 2026-07-04.
Framework decision made explicitly: **keep the hand-rolled ws server** (E31 rooms + sqlite
persistence already work and are probe-tested); steal Colyseus's reconnection *design*
(grace window + seat reservation) rather than migrating. Reopen the Colyseus question only if
E04 (server-authoritative) is ever revived.

## Key design points

- Probe 34 is the batch's regression gate — build it first, extend it every story.
- User-reported symptom "remote cars time-delayed": partly by design (fixed 100 ms interp
  delay + 150 ms extrapolation cap). S52.4 makes it adaptive; the probe metric makes the
  perceived delay visible so we stop guessing.
- P094/P115 shared a pattern: error paths silently swallowed (unchecked returns, no reentrancy
  guard). Fuzz story hunts siblings of that pattern.
- Server keeps client-relayed authority model — hardening, not redesign.

## Epic-start observations (2026-07-04, code read)

- **Room seat already survives a ws drop**: RoomStore membership is REST-keyed by sessionId
  and only removed via `/rooms/:id/leave` — a dropped socket never removes you. The reconnect
  gap is purely client transport (`ServerConnection` has no retry; `NetworkController.stop()`
  is a stub "E04 will add explicit close + reconnect").
- **Resume is nearly automatic**: roomId/trackId/carType ride on EVERY outbound PlayerState
  (`setContext`), and the server re-learns `roomIdByWs` from the first message after
  reconnect. So S52.2 = client backoff + intentional-close flag + UI indicator; no server
  seat-reservation work needed (verify in probe).
- **ws text frames are free**: server only ever sends binary protobuf; the client's
  `onmessage` explicitly ignores non-ArrayBuffer data. JSON text frames are a clean,
  backward-compatible side channel for S52.3 room pushes. Server needs a sessionId→ws map
  (learned per message like `roomIdByWs`) to push on REST-triggered room changes.
- **Probe harness** (`scripts/visual-probe.mjs`) reuses already-running servers on :9000/:3000
  — probes must NOT kill the shared game server. Connection-drop drills are simulated
  client-side via a facade helper that force-closes the underlying WebSocket.
- Perceived-delay metric: at remote render, `ServerTimeSync.now() - interpolated.sampledTimeMs`
  aggregated per frame (PlayerManager samples `Interpolator.sample` at
  `GameLoopDriver.ts:290`'s renderTime).

## Debugging gotcha (S52.3, 2026-07-06)

Probe 34's push assertions failed while a raw-ws script against a scratch server passed. Root
cause: a **stale `ts-node server.ts` from 2 days prior** was still bound to :3000 — the probe
harness (by design) reuses an already-running game server, so the browser talked to pre-E52.3
code. The `roomEventsReceived` diag counter pinned it: 0 in the browser while the scratch
server pushed fine. **Before debugging "server doesn't do X" via probes: `lsof -ti :3000` and
check the process age.** Filed a fix candidate for E58 ops (server /healthz could expose a
build/boot stamp the probe harness verifies).

## S52.4 measurements (probe 34, headless harness, both clients on one machine)

- Send cadence under harness CPU contention: p90 arrival gap ≈ 51–55 ms (~20 Hz, not the
  nominal ~30 Hz) → adaptive delay ≈ 102–110 ms ≈ the old fixed 100. On a true 30 Hz cadence
  the rule yields 66 ms (unit-tested) — the win materializes on real links, not in the harness.
- Under 80 ms simulated delivery jitter: delay adapts to ~180–200 ms and max per-frame remote
  jump stays ≈ 9 world units while the peer drives (no teleports). Perceived-delay p90 stays
  ≤ 200 ms (budget 250).
- **Design lesson:** measure ARRIVAL gaps (receiver clock), not sender-clock gaps — sender
  stamps are equidistant regardless of network smear; N8 flaked until the signal was switched.

## Estimate (calibration)

Batch start epoch 1783181126 (2026-07-04). Whole batch quoted "MVP 1–2 days of sessions,
polish-complete ~a week of sessions". Per-epic gut for E52: "half a day" → calibrated: low
single-digit hours. Logging actual at batch close.
