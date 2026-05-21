# Notes — Epic 04: server-authoritative

## Confirm-scope rule

This is the biggest epic in the backlog. **Stop and confirm scope with the user before starting.** Default to the minimal viable form — the user explicitly said they don't urgently need this and only want it because "doesn't hurt either". Don't build a full Quake-style client prediction stack on that mandate.

## Likely shared physics module

`src/components/Car/Car.ts` and friends would need to run on both client and server. Server is Node — no DOM, no Canvas. Audit `Car.ts` imports for browser-only dependencies before deciding extraction strategy.

## Required precondition

E03 must be complete — server-authoritative depends on a clean state contract on the client (`state-contract.md`).

## Deferred 2026-05-21

Skipped during the E02–E05 queue run. Owner confirmed scope C: skip E04 entirely, go straight to E05 (track-sharing). Three options were on the table:

- **A) Full server-authoritative** — extract Car physics into a shared module, server sim at 60Hz, client prediction + reconciliation. Real architectural payoff but 1-2 days of work with real regression risk for a feature the owner doesn't actively need.
- **B) Minimal hardening** — keep server as relay but add input validation + clamps. ~3 hours, closes the worst anti-cheat hole without architectural upheaval.
- **C) Skip entirely** — defer until competitive multiplayer or persisted leaderboards become a real ask. ← **chosen**

Revisit when one of these triggers fires:
- Reports of cheating (impossible scores, teleports)
- Decision to add persistent leaderboards (E05's track-sharing is the next milestone there)
- Move toward ranked / competitive multiplayer modes
