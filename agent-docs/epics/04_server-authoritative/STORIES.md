# Epic 04: Server authoritative

Server owns physics simulation. Client sends input, predicts locally, reconciles to server snapshots. Server stops accepting raw `PlayerState` from clients.

**Findings Reference:** `findings/audit-2026-05.md` Part 3 ("Server is a relay, not authority").

> **⚠️ STOP before starting this epic.** Confirm scope with the user. Full client-side prediction + reconciliation is the spec; a smaller "server just validates" pass is also viable. The user said: *"authoritative seems like the way forward tbh. dont really need it right now but doesnt hurt either"* — so over-engineering would be wrong. Default to the minimal viable form: server runs physics, broadcasts snapshots, client interpolates. Add prediction only if it's needed for feel.

## Story 4.1 — Define input message schema

**As a** developer
**I want** a `PlayerInput` protobuf type carrying steering/throttle/brake/handbrake/boost + client sequence + client time
**So that** clients send intent, not state

### Acceptance Criteria
- [ ] `src/assets/player.proto` adds `PlayerInput` message
- [ ] Generated TS types referenced from client + server
- [ ] `src/components/Player/Player.ts` (or InputController) produces a `PlayerInput` per tick
- [ ] Build, typecheck, tests pass

## Story 4.2 — Server-side physics step

**As a** developer
**I want** the server to integrate physics for each connected player based on received input
**So that** positions are authoritative

### Acceptance Criteria
- [ ] `server.ts` owns a sim tick at a fixed rate (e.g. 60Hz)
- [ ] Physics module shared between client and server (extract from `src/components/Car/`?) — document the extraction in NOTES.md
- [ ] Server applies input to the player's car state and integrates
- [ ] Clients can no longer overwrite server state by sending fake snapshots (server ignores client `PlayerState`)

## Story 4.3 — Server broadcasts authoritative snapshots

**As a** developer
**I want** the server to broadcast its own authoritative `PlayerState` per tick
**So that** clients have a truth to reconcile against

### Acceptance Criteria
- [ ] Server emits snapshots at a fixed rate (e.g. 20Hz, lower than physics)
- [ ] Snapshot contains server tick + server time + per-player position/velocity/score
- [ ] Existing `Interpolator` / `SnapshotBuffer` consume these unchanged
- [ ] Build, typecheck, tests pass

## Story 4.4 — Client-side input prediction (deferred decision)

**As a** developer
**I want** the local player's car to render based on locally-predicted input, with a hook for server reconciliation when snapshots arrive
**So that** input feels responsive

### Acceptance Criteria
- [ ] **Decision in NOTES.md**: implement client prediction now, or defer to a follow-up epic? (Default per user feedback: defer unless feel is bad.)
- [ ] If implemented: input replay buffer, reconciliation strategy, error threshold for snap vs lerp
- [ ] If deferred: file as Epic 4.5 backlog; close 4.4 with explicit "deferred — see Epic 4.5"

## Story 4.5 — Anti-cheat sanity floor

**As a** developer
**I want** the server to reject inputs with impossible values (speed > max, teleport > N px/tick)
**So that** the simplest cheats are blocked

### Acceptance Criteria
- [ ] Server validates input bounds and clamps or rejects
- [ ] Rejections logged (low-volume `console.warn`)
- [ ] Documented in NOTES.md
