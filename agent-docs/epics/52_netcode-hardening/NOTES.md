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

## Estimate (calibration)

Batch start epoch 1783181126 (2026-07-04). Whole batch quoted "MVP 1–2 days of sessions,
polish-complete ~a week of sessions". Per-epic gut for E52: "half a day" → calibrated: low
single-digit hours. Logging actual at batch close.
