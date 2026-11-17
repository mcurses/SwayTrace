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

### S62.2) a second recording is
added that drives into walls, made with the old collision code; it must match bit for bit after.

## Stories

### S62.1 — A slow spell does not leave a backlog

**ACs:**
- [ ] When a frame hits the step cap, the unspent time beyond one step is dropped, so the next
      frame starts fresh instead of running at the cap forever.
- [ ] At normal frame rates nothing changes: the same steps run and the interpolation fraction
      stays within 0..1.

### S62.2 — Wall collision looks only at nearby walls

**ACs:**
- [ ] A recording of a car driving into walls is pinned before the change and matches bit for
      bit after it.
- [ ] For every tested position on real tracks the new lookup returns exactly the hit the old
      full scan returned (same wall, same distance, same normal), including "no hit".
- [ ] A step far from any wall tests no wall segment and allocates no vectors for them.

### S62.3 — The test API is not shipped to players

**ACs:**
- [ ] The test API is constructed once.
- [ ] It is loaded on demand (local development, or an explicit debug switch) and is not part of
      the bundle a normal player downloads.
- [ ] The browser probes still find it.

### S62.4+ — Track load, lighting and trails

Written after the rendering design is in (see NOTES).

### S62.9 — Numbers and the phone procedure

**ACs:**
- [ ] Desktop before/after numbers (canvas memory at load and at rest, frame time) are recorded
      in `agent-docs/findings/`.
- [ ] A short procedure for the real-iPhone run with Safari Web Inspector over USB is written,
      naming what to record.
