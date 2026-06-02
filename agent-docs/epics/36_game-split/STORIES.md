# E36 — Game.ts split

Status: 🟡 Partial (2026-06-02) — DayCycleManager + HotkeyManager shipped (Game 2040→1955 LOC). TrackLoader + SessionManager + WorldClockSync deferred — TrackLoader is the big one (~400 LOC of intertwined track-lifecycle logic) and needs its own focused pass.

## Why

`src/Game.ts` is 2040 LOC and owns the runtime god-class. Plan-agent
identified 5 cohesive splits.

## Stories

## S36.1 — DayCycleManager

Extract day-cycle + lighting + world-clock state → `src/runtime/DayCycleManager.ts`.

- [x] `?time=HHMM` still pins; auto-cycle still ticks.
- [x] Editor day-cycle slider still drives.

## S36.2 — SessionManager (deferred)

Extract session bootstrap + pose save + name/car/track setters → `src/runtime/SessionManager.ts`.

- [ ] Deferred — sessionSnapshot is consumed in many places (PlayerManager attach, track selection, pose restore, carType). Needs careful interface design before extraction.

## S36.3 — TrackLoader (deferred)

Extract `loadTrack`, `applyMapSize`, `applyExtraRegions`, `applyLayerTransitions`, `loadDecorationsForTrack`, `loadBackgroundLayersForTrack`, `loadLightForTrack`, `loadDeepBackgroundForTrack`, `publishCurrentTrackIfLocal`, `ensureTrackAvailableLocally`, `bootstrapSharedTrackFromUrl`, `rerenderTrack`, `renderLayerCanvases` → `src/runtime/TrackLoader.ts`.

- [ ] Deferred — the biggest win (~400 LOC) but also the most coupled: touches track, playerManager, miniMap, decorations, scheduler. Needs its own focused pass.

## S36.4 — HotkeyManager

Extract all `this.inputController.handleKey(...)` bindings → `src/runtime/HotkeyManager.ts`.

- [x] All hotkeys (U/L/H/T/C/P/B/etc.) work as before.

## S36.5 — WorldClockSync (not needed)

DayCycleManager absorbed `worldClock` + `serverTimeOfDay()` directly without growing too big — no separate module needed.

- [x] Implemented inside DayCycleManager.

## S36.6 — Verify

- [ ] Game.ts under 1000 LOC. (Partial — 2040 → 1955, ~4% shed. The big TrackLoader extraction would get us much closer.)
- [x] Build + typecheck clean.
- [x] Tests 368/371 (3 baseline failures unchanged).
- [x] Live deploy on cars.puhoy.net responds 200.
