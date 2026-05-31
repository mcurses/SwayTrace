# Epic 28 — notes

## Current state (pre-epic, 2026-05-31)

- `server.ts` is stateless beyond the track-sharing files (`~/.swaytrace/tracks/`)
  + collectibles state. Each ws connection is anonymous (no identity beyond
  socket).
- Best lap & path: localStorage via `PlayerManager.loadBestMs` /
  `saveBest` (`src/players/PlayerManager.ts:227-263`). Key:
  `bestLap_ms__${trackName}__${playerId}` and `bestLap_path__...`.
- Ghost replay: localStorage via `GhostController` / `GhostReplay`
  (`src/race/GhostController.ts`, `src/race/GhostReplay.ts`).
- Pose: never persisted — fresh spawn at start-line on every load.
- Existing `Session` class (`src/components/Session/Session.ts`) keeps a
  localStorage-based session id — shared across tabs, NOT what we want
  for per-tab identity. We don't touch it in this epic (S28.4 routes
  best-lap reads through the new layer; the localStorage Session stays
  for now as a name/carType cache).

## Decisions locked with user

- SQLite (better-sqlite3, synchronous, file-backed).
- Identity is per-tab (sessionStorage), so two tabs = two players.
- Car restore = zero-velocity park (no physics state restore — twitchy).
- Time-of-day is wall clock; not part of restore.

## Architectural choice: HTTP vs WS for session

Going HTTP for the session API. Reasons:
- Keeps the WS broadcast hot path untouched (no proto changes).
- Bootstrap is one fetch at game start (no chicken-and-egg with the WS
  connection sequence).
- `sendBeacon` for the unload save is HTTP-only.

## Risks / open questions

- **Migration**: existing players' localStorage best-laps need a one-shot
  upload so they don't lose history on first reload. S28.4 handles this.
- **trackId vs trackName**: the existing best-lap key uses `trackName`,
  but track sharing uses `id`. For shared tracks `id` is stable; for
  built-ins the name is the id. Use track `id` consistently in the new
  server schema; alias `trackName` → `trackId` during migration if
  needed.
- **Pose vs collision**: parking the car at a saved pose might land
  inside a wall if the track has changed since the save. Mitigation:
  if `geoLayerAt(saved pose)` disagrees with `saved layer`, fall back
  to start-line spawn. Document in S28.6 ACs.
- **sqlite + tests**: better-sqlite3 supports `:memory:` for tests. No
  filesystem mocking needed.
- **Concurrent writes**: better-sqlite3 is sync; ws + http requests
  serialise through the Node event loop. No locking needed.
