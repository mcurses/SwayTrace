# Notes — Epic 04: server-authoritative

## Confirm-scope rule

This is the biggest epic in the backlog. **Stop and confirm scope with the user before starting.** Default to the minimal viable form — the user explicitly said they don't urgently need this and only want it because "doesn't hurt either". Don't build a full Quake-style client prediction stack on that mandate.

## Likely shared physics module

`src/components/Car/Car.ts` and friends would need to run on both client and server. Server is Node — no DOM, no Canvas. Audit `Car.ts` imports for browser-only dependencies before deciding extraction strategy.

## Required precondition

E03 must be complete — server-authoritative depends on a clean state contract on the client (`state-contract.md`).
