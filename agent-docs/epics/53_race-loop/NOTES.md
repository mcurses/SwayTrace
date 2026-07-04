# E53 — Notes

## Why

The core "playtestable game" ask (2026-07-04): Trackmania-Nations-style — simultaneous spawn,
countdown, fixed race duration, ranking by best lap at the end. User explicitly wants "something
very simple".

## Key design points

- Race state machine is a PURE server module with injected clock — the whole lifecycle is
  unit-testable without sockets.
- Countdown sync rides the existing `ServerTimeSync` offset (already proven for the day cycle).
- Authority model unchanged (client-reported laps, server-stamped) — consistent with the E52
  decision to harden, not redesign. Anti-cheat is explicitly out (E04 deferred).
- Lap-counts-if-stamped-before-deadline is the tie rule (documented in S53.1).
- Depends on E52.3 push channel — E52 must land first.
