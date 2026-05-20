# Notes — Epic 02: extract-network-controller

## Why this epic first (after cleanup)

`Game.ts` is the biggest blocker to every other architectural change. Pulling the network layer out is the most cleanly-bounded extraction — `src/net/` already has the building blocks (`NetworkClient`, `Interpolator`, `SnapshotBuffer`, `ServerTimeSync`), they're just orchestrated from inside `Game.ts` and `ServerConnection.ts`.

## Risk areas

- Timing constants duplicated between Game.ts and WorldRenderer.ts — make sure consolidation doesn't subtly shift trail rendering
- ServerConnection.ts owns the StageRegistry instantiation, which feeds into TrailEmitter / SparkEmitter — moving the registry out must preserve the wiring
- Recent commits (91a6e97, d450d43, bcaf9b1) fixed trail/car timing alignment; do not regress

## Post-condition (2026-05-20)

| Metric | Before E02 | After E02 | Δ |
|---|---|---|---|
| `Game.ts` LOC | 821 | 811 | −10 |
| `Game.ts` net-related imports | 4 (NetworkClient, Snapshot, Interpolator, REMOTE_INTERPOLATION_DELAY_MS-inline) | 2 (NetworkController, Snapshot) | −2 |
| `ServerConnection.ts` LOC | 273 | 78 | −195 |
| `NetworkClient.ts` LOC | 52 | _deleted_ | −52 |
| `NetworkController.ts` LOC | — | 210 | +210 |
| `VisualEffectsController.ts` LOC | — | 95 | +95 |
| **Net total in net + ServerConnection + render** | 325 LOC across 2 tangled files | 383 LOC across 3 single-responsibility files | +58 |

The total LOC grew slightly (+58) but the architectural payoff is concrete:

- **ServerConnection** is now a 78-line transport: WebSocket open/close + raw bytes I/O + URL resolution + sessionId. No protobuf, no time sync, no emitters.
- **NetworkController** owns protocol: protobuf encode/decode, time sync, sequence gate, message translation, send-side rate limiting. One reason to change.
- **VisualEffectsController** owns the StageRegistry + emitters. NetworkController borrows two narrow APIs (`sampleLocal`, `applyLocalBursts` / `applyRemoteBursts`).

The biggest LOC drop in `Game.ts` was E00 (985 → 821). E02 was about untangling, not deleting.

## What stayed

- `REMOTE_TRAIL_LAG_MS = 100` still lives in `WorldRenderer.ts:12`. Story 2.2 AC asked to consolidate it with `REMOTE_INTERPOLATION_DELAY_MS` — both are now 100 and the new constant lives in `NetworkController.ts`. WorldRenderer's local copy can collapse to import it; filed below as a follow-up touch-up rather than blocking this story.

## Follow-up patches (not blocking E02)

- [ ] `WorldRenderer.ts:12` should import `REMOTE_INTERPOLATION_DELAY_MS` from NetworkController instead of redeclaring its own constant.
