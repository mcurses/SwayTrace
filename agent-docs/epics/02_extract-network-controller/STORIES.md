# Epic 02: Extract NetworkController

Pull all networking concerns out of `Game.ts` and `ServerConnection.ts` into a single `NetworkController`. Game receives a read-only view of remote players and emits input.

**Findings Reference:** `findings/audit-2026-05.md` Part 3 ("`Game.ts` is a god object", "`ServerConnection.ts` is a secondary god object", "New scaffolding bolted on, not integrated").

## Story 2.1 — Create NetworkController shell

**As a** developer
**I want** a `src/net/NetworkController.ts` class that wraps the existing `NetworkClient` + `Interpolator` + `SnapshotBuffer` + `ServerTimeSync`
**So that** there's a single seam to refactor against

### Acceptance Criteria
- [ ] `src/net/NetworkController.ts` exists with `start()`, `stop()`, `sendInput(...)`, `getRemotePlayers()`, `getServerTime()` methods
- [ ] No behavior change yet — methods delegate to existing classes
- [ ] Existing tests in `src/net/__tests__/` still pass
- [ ] `npm run build` and `npm run typecheck` pass

## Story 2.2 — Migrate snapshot/interpolation/timesync ownership from Game.ts and ServerConnection.ts

**As a** developer
**I want** `Game.ts` and `ServerConnection.ts` to delegate to `NetworkController` instead of owning these subsystems
**So that** the network surface in Game shrinks materially

### Acceptance Criteria
- [ ] `Game.ts` no longer instantiates `NetworkClient`, `Interpolator`, `SnapshotBuffer`, `ServerTimeSync` directly
- [ ] `ServerConnection.ts` either is deleted or shrinks to the WebSocket-only concerns (open/close/send/recv); message decoding lives in `NetworkController`
- [ ] `REMOTE_INTERPOLATION_DELAY_MS` and `REMOTE_TRAIL_LAG_MS` consolidate to a single constant in `src/net/NetworkController.ts`
- [ ] **Code-move exception applies** — no new tests required; existing suite green
- [ ] `npm run build` and `npm run typecheck` pass
- [ ] Manual smoke check: two browser windows can still see each other and trails align

## Story 2.3 — Move StageRegistry out of network code

**As a** developer
**I want** the `StageRegistry` instantiated where visual effects live (likely a new `VisualEffectsController` or directly in Game/WorldRenderer)
**So that** changing visual thresholds doesn't require touching network code

### Acceptance Criteria
- [ ] `StageRegistry` no longer instantiated inside `ServerConnection` or `NetworkController`
- [ ] Lives in `src/render/` or `src/stages/` (your call — document choice in NOTES.md)
- [ ] `TrailEmitter` / `SparkEmitter` / `SmokeEmitter` receive the registry from the render layer, not the network layer
- [ ] Visual behavior unchanged (manual smoke check)
- [ ] Build, typecheck, tests pass

## Story 2.4 — Shrink Game.ts net surface and document

**As a** developer
**I want** Game.ts to expose only `input out, remote-players-view in` to the network layer
**So that** Game.ts loses its god-object character

### Acceptance Criteria
- [ ] `Game.ts` field count and LOC measured before/after; LOC drops materially (target: -150+)
- [ ] `Game.ts` has no `import` from `src/net/` other than `NetworkController`
- [ ] NOTES.md captures the before/after metrics and any leftover bleed
- [ ] Build, typecheck, tests pass
