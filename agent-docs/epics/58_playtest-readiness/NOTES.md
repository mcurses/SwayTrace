# E58 — Notes

## Why

User 2026-07-04: "walk the path yourself as an agent, really end-to-end, and see what's more
cumbersome than it needs to be" + DoS worries + wanting to post in online forums. This epic is
the batch's exit gate.

## Key design points

- Written as a checklist-pass on purpose; refine at epic-start against what E52–E57 actually
  shipped.
- Friction findings follow the honest-accounting rule: structural fixes become stories, the
  epic reports incomplete rather than hiding them.
- The ws rate caps must sit comfortably above real cadence (~30 msg/s per client) — hardening
  must never touch legit play.
