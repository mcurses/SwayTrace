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

## Estimate (calibration)

Batch start epoch 1783181126 (2026-07-04). Whole batch quoted "MVP 1–2 days of sessions,
polish-complete ~a week of sessions". Per-epic gut for E52: "half a day" → calibrated: low
single-digit hours. Logging actual at batch close.
