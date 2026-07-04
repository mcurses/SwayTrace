# E56 — Notes

## Why

User decision 2026-07-04: Discord/GitHub OAuth (over username+password and invite codes).
Explicit abuse concerns: offensive tracks ("Hakenkreuzstrecken"), oversized-payload DoS.
Gate is upload-only — anonymous instant-drive is sacred.

## Key design points

- OAuth server-side only; `DEV_FAKE_AUTH=1` fake provider makes the ENTIRE pipeline testable
  without real creds (hard-off in production). Real Discord app registration = **user handoff**
  (~5 min, walk them through it at epic close).
- Rate limit is per-account rolling 24 h; re-publishing your own existing track is exempt
  (otherwise iterating on a track burns the quota — friction the user explicitly wants low).
- Direct `?track=` links to pending tracks still work: moderation gates DISCOVERY (community
  browser), not private sharing. Deliberate playtest-friendly tradeoff, documented in S56.3.
- Depends on nothing in the batch (parallel-safe), but scheduled after E52–E55 per agreed order.
