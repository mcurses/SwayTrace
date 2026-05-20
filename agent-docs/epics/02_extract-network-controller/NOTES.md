# Notes — Epic 02: extract-network-controller

## Why this epic first (after cleanup)

`Game.ts` is the biggest blocker to every other architectural change. Pulling the network layer out is the most cleanly-bounded extraction — `src/net/` already has the building blocks (`NetworkClient`, `Interpolator`, `SnapshotBuffer`, `ServerTimeSync`), they're just orchestrated from inside `Game.ts` and `ServerConnection.ts`.

## Risk areas

- Timing constants duplicated between Game.ts and WorldRenderer.ts — make sure consolidation doesn't subtly shift trail rendering
- ServerConnection.ts owns the StageRegistry instantiation, which feeds into TrailEmitter / SparkEmitter — moving the registry out must preserve the wiring
- Recent commits (91a6e97, d450d43, bcaf9b1) fixed trail/car timing alignment; do not regress
