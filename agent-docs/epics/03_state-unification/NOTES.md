# Notes — Epic 03: state-unification

## Pre-condition

Story 3.1 is pure analysis on purpose — without an inventory it's too easy to miss writers and end up with state that drifts again.

## Out of scope

Don't try to make GameState reactive (no signals/observables). Plain getter + event emission is fine. This is groundwork for E04, not a state-management framework.

## Inventory (Story 3.1)

### Source of truth

`GameState` (`src/runtime/state/GameState.ts`) holds a single `Session` reference. Every state mutation flows through one of its methods — which mutate the `Session` object in-place and emit a `session:*` event on the `GameEventBus`.

| GameState method | Mutates | Emits |
|---|---|---|
| `ensureSession()` | initialises `session` from localStorage or new | `session:updated`, `session:trackChanged`, `session:carChanged` (once) |
| `updatePlayerName(name)` | `session.playerName` | `session:updated` |
| `updateCarType(t)` | `session.carType` | `session:carChanged`, `session:updated` |
| `updateTrack(name)` | `session.trackName` | `session:trackChanged`, `session:updated` |
| `setScore(track, score)` | `session.scores[track]` | `session:updated` |
| `setSession(s)` | replaces `session` reference | `session:updated`, `session:trackChanged`, `session:carChanged` |
| `persist()` | (writes to localStorage) | none |

### Game.ts writers — every state mutation site

All flow through `this.state` (a `GameState`):

| Game.ts line | Call | Notes |
|---|---|---|
| `setup()` :151 | `this.state.ensureSession()` | one-time init; assigned to `this.session` |
| `setup()` :154 (scheduler) | `this.state.persist()` | periodic save |
| openEditor action :245 | `this.state.updateTrack(trackId)` | UI-triggered |
| simStep :370 | `this.state.setScore(trackName, localPlayer.score)` | per-frame after physics |
| handleEditorExport :571 | `this.state.updateTrack(bundle.id)` | editor publish |
| setCarType :621 | `this.state.updateCarType(carTypeName)` | UI-triggered |
| loadTrack :629 | `this.state.updateTrack(name)` (conditional) | UI- and editor-triggered |
| setPlayerName :655 | `this.state.updatePlayerName(name)` | UI-triggered |
| createTrackFromBestLap :737 | `this.state.updateTrack(bundle.id)` | UI-triggered (key N) |

### Game.ts readers — the re-read bug

`Session` is mutated in-place. The `this.session` field in `Game.ts` is set once at `:151` and holds a stable reference. Every `this.session = this.state.getSession()` line below is reassigning the same reference — **a no-op left over from a paranoid coding pattern.**

| Line | Form | Action |
|---|---|---|
| 246 | `this.session = this.state.getSession();` (post `updateTrack`) | delete |
| 371 | `this.session = this.state.getSession();` (post `setScore`) | delete |
| 572 | `this.session = this.state.getSession();` (post `updateTrack`) | delete |
| 622 | `this.session = this.state.getSession();` (post `updateCarType`) | delete |
| 631 | `this.session = this.state.getSession();` (post `updateTrack`) | delete |
| 656 | `this.session = this.state.getSession();` (post `updatePlayerName`) | delete |
| 738 | `this.session = this.state.getSession();` (post `updateTrack`) | delete |

**7 deletions.** No replacement needed — `this.session` is already up-to-date because Session mutates in-place.

### UI reads

`Game.ts` calls `this.ui.updateScores(...)` and `this.ui.updateHUD(...)` imperatively every frame in `renderFrame()`. Those are not state mutations per se — they push per-frame derived data to the UI. They stay imperative because they're hot-path render output, not state changes. Story 3.3 routes the **session-shaped** changes through events instead.

### EventBus today

`GameState` already emits four session events. Subscribers exist in:
- `src/ui/mount.tsx` — subscribes to `ui:openTrackManager` / `ui:closeTrackManager` (not session events yet)
- `src/Game.ts` — emits but doesn't subscribe to session events
- `src/mode/*` — emits mode events

**No code currently subscribes to `session:updated`, `session:trackChanged`, or `session:carChanged`.** The events are fire-and-forget. Story 3.3 wires the first real subscriber: the playerManager mirror (currently maintained by explicit calls).

## Plan

- **3.2**: Delete the seven no-op re-reads. Keep `this.session` as the single in-place mutable view.
- **3.3**: PlayerManager currently has its name/car/score set explicitly when the local player is added (Game.ts:341-343). Route those updates through a `session:updated` subscription so PlayerManager stays in sync when any field changes (today only the initial values flow).
- **3.4**: `agent-docs/findings/state-contract.md` documents: GameState is sole writer; Session is mutated in-place; subscribers react to `session:*` events.
