# State contract — SwayTrace

Documents where state lives, who can mutate it, and how subscribers stay in sync. Created as the deliverable for E03 story 3.4. Update this file whenever the contract changes.

## Three stores, three responsibilities

| Store | Owns | Lifetime |
|---|---|---|
| `GameState` (`src/runtime/state/GameState.ts`) | The single `Session` — player name, car type, current track, per-track high scores | App lifetime; persisted to `localStorage` |
| `Game` instance fields (`src/Game.ts`) | Live frame state — current track object, camera, canvas, world scale, particle system, scheduler. **Never** session-shaped data | Recreated each `setup()` call (today: app lifetime) |
| `NetworkController` (`src/net/NetworkController.ts`) | Network protocol state — server clock, sequence gate, pending stamp/burst buffers | Per-connection; reset on disconnect |

`PlayerManager` keeps its own per-player state (cars, scores, lap counters) but is not a *store* — it's mirrored from `GameState` via events.

## The one rule

**`GameState` is the sole writer of session-shaped data.** No other code mutates `Session` directly. `Game`, `PlayerManager`, UI components, etc. only read `Session` or subscribe to `session:*` events.

## Mutation flow

```
caller            GameState              EventBus           subscribers
  |                  |                      |                     |
  |--update*()------>|                      |                     |
  |                  |--mutates session---->|                     |
  |                  |--emits session:*---->|--fans out---------->|
  |                  |                      |                     |
```

Mutations happen **in place** on the `Session` object. `Game.ts` holds one stable reference to that object — it does not need to re-read after a setter.

## GameState methods → events

| Method | Mutates | Emits |
|---|---|---|
| `ensureSession()` | initializes from localStorage or default | `session:updated`, `session:trackChanged`, `session:carChanged` (once at init) |
| `updatePlayerName(name)` | `session.playerName` (trimmed to 8 chars) | `session:updated` |
| `updateCarType(type)` | `session.carType` | `session:carChanged`, `session:updated` |
| `updateTrack(name)` | `session.trackName` | `session:trackChanged`, `session:updated` |
| `setScore(track, score)` | `session.scores[track]` | `session:updated` |
| `setSession(s)` | replaces the `session` reference | `session:updated`, `session:trackChanged`, `session:carChanged` |
| `persist()` | writes `session` to localStorage | — |

## EventBus subscribers

| Subscriber | Listens to | Purpose |
|---|---|---|
| `Game.setup()` | `session:carChanged` | mirror `carType` into PlayerManager |
| `Game.setup()` | `session:updated` | mirror `playerName` into PlayerManager |
| `mountUI` (`src/ui/mount.tsx`) | `ui:openTrackManager`, `ui:closeTrackManager` | open/close the track-manager modal |

(`network:*` and `mode:*` events have other subscribers — see `GameEvents.ts`.)

## What's *not* in scope of this contract

- **Per-frame derived data** pushed to the UI (`ui.updateHUD`, `ui.updateScores`) is imperative and hot-path — not state, just a render pipe. Don't try to route it through events.
- **Local physics state** on `Car` and `Player` (position, velocity, drift score) is owned by those objects. The lap counter and per-track score eventually flow into `GameState.setScore`, but the running per-frame drift score belongs to `Player`.
- **Network buffers** in `NetworkController` (pending stamps/bursts) are an implementation detail of rate-limiting. Not state to be mutated from outside.

## Adding a new field

To add a field to `Session`:
1. Add it to `Session` and any persistence (`Session.saveToLocalStorage` / `loadFromLocalStorage`)
2. Add a `GameState.updateField(value)` method that mutates and emits `session:updated` (and a more specific event if appropriate)
3. Subscribe in any place that needs to react — never read `Session` defensively in a hot loop
4. Update this file

## TerrainFeature union (E45.3, 2026-06-12)

`TerrainFeature` is now a discriminated union: `MountainFeature | SlicedModelFeature`
(`src/editor/EditorState.ts`). `kind: 'model'` features store baked slice polygons
(normalized local units) + one color per slice — never mesh data. Contract points:

- **Narrow on `kind === 'model'`**, and route everything else through the mountain
  path. Legacy code was lenient about unknown kinds (`expandMountainRings` returns []);
  kind-generic helpers live in `src/editor/terrainFeatureUtil.ts` and preserve that.
- Bundle serialization: model features are deep-copied (`cloneTerrainFeature`) —
  mountains keep the legacy shallow spread.
- Editor→world scaling at load (`TrackLifecycle.applyExtraRegions`): mountains scale
  `baseRadius`, models scale `scale`; slice polygons stay normalized.
- Render: model slices become `MountainBlob`s inside `computeMountainBlobs` (no
  metaball field), so game composite + editor preview + blob shadows all work with
  zero per-frame changes. Blobs may now carry `holes` (opposite winding, carved by
  the nonzero fill rule at both Path2D build sites).
