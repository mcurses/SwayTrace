# E62 — Survives on a phone

**Goal:** a phone that is slow or short on memory still plays: the game recovers from a slow
spell instead of falling further behind, a track load does not spike canvas memory, and a
dropped graphics context does not leave a black or unlit screen. Driving feel is not changed.

## Current state

From the 2026-11 review (`agent-docs/findings/review-2026-11.md`, "Phone risks (unmeasured)"):

- The loop caps the steps it runs per frame but keeps the unspent time, so below about 15 fps
  the backlog grows without bound and the game never catches up (`src/core/GameLoop.ts`).
- Wall collision walks every wall segment 120 times a second and allocates two vectors per
  segment (`src/components/Playfield/trackGeometryQueries.ts`).
- Track load builds the big layer canvases more than once and bakes lighting synchronously;
  the lighting GL context has no loss handling; trail fades re-upload tiles.
- The 1100-line test API (`src/agent/AgentFacade.ts`) ships to every player and is constructed
  twice (`src/main.ts` and `src/runtime/RuntimeShell.ts`).
- None of this has been measured on a real phone.

## Findings Reference

- `agent-docs/findings/review-2026-11.md`
- `src/core/GameLoop.ts`, `src/Game.ts` (loop config), `src/config/GameConfig.ts`
- `src/components/Playfield/trackGeometryQueries.ts`, `Track.ts`, `TrackLayerGeometry.ts`
- `src/main.ts`, `src/runtime/RuntimeShell.ts`, `src/agent/AgentFacade.ts`
- `src/runtime/TrackLifecycle.ts`, `src/render/`, `src/components/Playfield/TrackLightingBake.ts`,
  `src/components/Trail/Trail.ts`, `src/debug/canvasMemory.ts`

## Non-Goals

- No change to physics constants, input mapping or boost behaviour. The step itself is untouched.
- Lap timing stays on the wall clock. Moving it to simulation time changes what a lap time means
  on a slow device (and on the leaderboard); that is the owner's decision, listed in NOTES.
- No fix for anything that only shows on a real phone until it has been measured there
  (diagnostics first). The real-iPhone run is the owner's step; this epic prepares it.

## Guard rail

The driving golden test (`src/runtime/__tests__/drivingFeel.golden.test.ts`) stays green and its
recording is never regenerated. Before wall collision is touched (S62.2) a second recording is
added that drives into walls, made with the old collision code; it must match bit for bit after.

## Stories

There is no S62.8: the number was held for a fix following from device numbers, and none was
built before the owner's real-iPhone run (see "Not built here" under S62.7 and S62.9).

### S62.1 — A slow spell does not leave a backlog

**ACs:**
- [x] When a frame hits the step cap, the unspent time beyond one step is dropped, so the next
      frame starts fresh instead of running at the cap forever.
- [x] At normal frame rates nothing changes: the same steps run and the interpolation fraction
      stays within 0..1.

### S62.2 — Wall collision looks only at nearby walls

**ACs:**
- [x] A recording of a car driving into walls is pinned before the change and matches bit for
      bit after it.
- [x] For every tested position on real tracks the new lookup returns exactly the hit the old
      full scan returned (same wall, same distance, same normal), including "no hit".
- [x] A step far from any wall tests no wall segment and allocates no vectors for them.

### S62.3 — The test API is not shipped to players

**ACs:**
- [x] The test API is constructed once.
- [x] It is loaded on demand (local development, or an explicit debug switch) and is not part of
      the bundle a normal player downloads.
- [x] The browser probes still find it.

### S62.4 — A track load builds the road surfaces once and frees the old ones first

Design: NOTES, "Rendering design". Today a load builds the big per-layer road canvases twice
(three times at boot) and leaves the old ones to the garbage collector, so two or three sets
are alive at the same moment.

**ACs:**
- [x] One load creates one canvas per road layer, on built-in and on custom tracks.
- [x] The previous track's road canvases are emptied (width 0) and their GPU copies dropped
      before the new ones are created.
- [x] No canvas is built at boot for the empty placeholder track.
- [x] The picture after a load is unchanged (parity probe).

### S62.5 — The lighting bake gives its memory back and says how long it took

**ACs:**
- [x] The bake's GL context is created once per bake at bake size (no throwaway full-size
      one) and released when the bake is done.
- [x] Old lighting canvases are emptied before being dropped.
- [x] A bake on a lost GL context reports failure instead of publishing empty lighting and
      remembering a bake time.
- [x] The time per bake pass is available to the debug stream.

### S62.6 — A phone that loses the graphics context a few times keeps the fast path

**ACs:**
- [x] The compositor falls back to Canvas2D for good only after five losses within ten
      seconds (the rule the ramp renderer already uses), not after two in a whole session.
- [x] After a restore the compositor draws through GL again and re-uploads its textures.
- [x] Loss and restore are written to the debug stream.

### S62.7 — Ramps stop creating a canvas every frame; texture uploads are counted

**ACs:**
- [x] Drawing a ramp over a trail reuses one scratch canvas instead of creating one per
      ramp per frame; the pixels are the same.
- [x] The bytes uploaded to the GPU per frame are counted by kind (trail tile, scratch,
      road surface, lighting) and visible in the debug breakdown.

Not built here (decided by device numbers, see S62.9): slicing the lighting bake over
several frames, and partial trail-tile uploads.

### S62.9 — Numbers and the phone procedure

**ACs:**
- [x] Desktop before/after numbers (canvas memory at load and at rest, frame time) are recorded
      in `agent-docs/findings/`.
- [x] A short procedure for the real-iPhone run with Safari Web Inspector over USB is written,
      naming what to record.
