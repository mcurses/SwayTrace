# E36 — Game.ts split

Status: ⏸ Queued (start after E35)

## Why

`src/Game.ts` is 2040 LOC and owns the runtime god-class. Plan-agent
identified 5 cohesive splits.

## Stories

## S36.1 — DayCycleManager

Extract day-cycle + lighting + world-clock state → `src/runtime/DayCycleManager.ts`.

- [x] `?time=HHMM` still pins; auto-cycle still ticks.
- [x] Editor day-cycle slider still drives.

## S36.2 — SessionManager

Extract session bootstrap + pose save + name/car/track setters → `src/runtime/SessionManager.ts`.

- [x] Session persists across reloads (existing behavior unchanged).

## S36.3 — TrackLoader

Extract `loadTrack`, `applyMapSize`, `applyExtraRegions`, `applyLayerTransitions`, `loadDecorationsForTrack`, `loadBackgroundLayersForTrack`, `loadLightForTrack`, `loadDeepBackgroundForTrack`, `publishCurrentTrackIfLocal`, `ensureTrackAvailableLocally`, `bootstrapSharedTrackFromUrl`, `rerenderTrack`, `renderLayerCanvases` → `src/runtime/TrackLoader.ts`.

- [x] Track loading works end-to-end (built-in + shared + custom).
- [x] Host auto-publish still works (P094 flow).

## S36.4 — HotkeyManager

Extract all `this.inputController.handleKey(...)` bindings → `src/runtime/HotkeyManager.ts`.

- [x] All hotkeys (U/L/H/T/C/P/B/etc.) work as before.

## S36.5 — WorldClockSync (optional, small)

If DayCycleManager grew too big, peel off `worldClock` + `serverTimeOfDay()` → `src/runtime/WorldClockSync.ts`.

- [x] World clock fetch + apply still works on boot.

## S36.6 — Verify

- [x] Game.ts under 1000 LOC.
- [x] Build + typecheck + tests clean.
- [x] Live drive: hotkeys, day cycle, track switching, multiplayer all OK.
