# SwayTrace

A 2.5D top-down racing game with a track editor, multiplayer, ramps,
collectibles, and a perspective-aware rendering pipeline built on
Canvas2D + WebGL2. Live at [cars.puhoy.net](https://cars.puhoy.net)
(prefer a Chromium-based browser).

## Quick start

```bash
npm install
npm run serve        # client at http://localhost:9000
npx ts-node server.ts # multiplayer server on :3000 (optional)
```

Build / lint / test:

```bash
npm run build
npm run typecheck
npm test
npm run lint
```

## How to play

| Key | Action |
|-----|--------|
| `↑` / `↓` | Accelerate / brake |
| `←` / `→` | Steer |
| `Space` | Handbrake (drift) |
| (no key) | Boost fires on its own whenever there is charge |

## Global hotkeys (in-game)

| Key | Action |
|-----|--------|
| `F` | Toggle browser fullscreen |
| `U` | Toggle HUD visibility (lap times, scores, minimap, boost bar) |
| `C` | Toggle checkpoint markers on the minimap |
| `T` | Open the Track Manager (load / rename / delete / share / export tracks) |
| `P` | Switch between Play mode and Editor mode |
| `N` | Create a new track from your current best lap — turns the recorded path into a playable track |
| `G` | Toggle the best-lap ghost car (translucent silhouette of your previous best, default ON) |
| `J` | Dump the last 64-frame jitter ring buffer to the live-debug stream (works without `?debug=1`) |

Hotkeys are ignored when typing in an input or textarea.

## URL parameter flags

| Param | Default | Effect |
|-------|---------|--------|
| `?debug=1` | off | Enables the JSONL live-debug event stream + day-cycle HUD overlay |
| `?nosparks=1` | sparks on | Disables spark particles (perf escape hatch) |
| `?noDaytime=1` | day-cycle on | Freezes the day/night ambient lighting cycle |
| `?collectibles=1` | off (P070 disabled) | Re-enables the E21 boost-orb collectibles |
| `?noghost=1` | ghost on | Disables the best-lap ghost (per-toggle persists via `G` to localStorage) |
| `?track=<id>` | — | Bootstraps a shared track by ID (server-side lookup, cached to localStorage) |

Runtime equivalents (toggle from DevTools): `window.__SWAYTRACE_DEBUG__`,
`window.__SWAYTRACE_NOSPARKS__`, etc.

## Features

### Driving
- **Drift physics** — `Space` lowers grip, raises turn rate. Drift score
  multiplies your frame score; longer drifts = bigger multiplier.
- **Boost** — fires on its own whenever there is charge (higher top speed
  + visible glow). Charge regenerates via drift or idle.
- **2.5D layers + ramps** — tracks are stacks of layers connected by
  ramp polygons. The car's `renderLayer` lerps smoothly across a ramp so
  the scale interpolates between the two layers' parallax factors.
- **Multiplayer** — connect to the server at `:3000/ws`, see other
  players' cars + trails interpolated in real time. Tracks can be shared
  via `T` → Share → URL.

### Race & time
- **Lap counter** — checkpoint-based, auto-derived from the track's
  centerline. Hysteresis prevents flicker at start line.
- **Best lap recording** — your best lap's time + waypoints
  (downsampled to ~800 points) are stored in `localStorage` per track
  per player as `bestLap_ms__<track>__<player>` and
  `bestLap_path__<track>__<player>`. Used by:
  - The HUD (Best / Last / Current lap times)
  - `N` to **synthesize a new track from your best lap** — fits a
    smoothed bezier centerline to the path and saves it as a new
    track bundle.
  - The **best-lap ghost** (E23, default ON) — a translucent silhouette
    of your last best lap that respawns on every start-line crossing
    and vanishes when its replay finishes. Toggle with `G`, opt out
    with `?noghost=1`. A `±s.mmm` delta under the best-lap HUD shows
    your live gap (green = ahead, red = behind).
- **Highscore panel** — table of best laps per player. Toggle with `U`.

### Visual
- **Trails on ramps (E22)** — trails sample through the warp polygon
  via a WebGL2 textured-quad pass so tire marks visibly follow the
  ramp tilt.
- **Street lamps (E24)** — auto-placed lamps every ~240 world units
  alternating sides along the centerline. Cast sun shadows by day;
  emit warm point-light halos at night through a WebGL2 bake pass
  that respects bridge silhouettes (lamp on a bridge → correct
  shadow on the underpass). Bake is gated: auto on ≤200 ms; the
  editor "Rebake lighting" button is always available.
- **Particles** — sparks on drift entry + cycle, smoke on heavy drift,
  pool-capped to stay under the per-frame budget.
- **Day-cycle lighting** — 5-minute ambient + shadow rotation. Sun is
  guaranteed never vertical so shadows always read.
- **Mountains** — metaball-blob terrain features; overlapping mountains
  merge into one organic blob per layer.
- **Parallax backgrounds** — editable per-track background layers
  (solid colors + tiled sprites + deep-bg) at negative layer indices.

### Track editor (`P` to enter)
Pick a tool with the letter keys, then click on the canvas.

| Key | Tool |
|-----|------|
| `V` | Select (marquee + Shift+click extend) |
| `P` | Pen — add centerline nodes |
| `L` | Finish line — drag a line across the track |
| `D` | Decoration — place sprites; auto-opens palette if none picked |
| `R` | Brush — paint sprites |
| `M` | Mountain — place terrain features |
| `Escape` | Back to Select + clear selection |

Editor view controls:

| Key | Action |
|-----|--------|
| `F` | Fit centerline to viewport |
| `1` | Reset zoom to 1:1, recentered |
| `Tab` | Toggle 2.5D preview (live ramp + bridge render) |
| `?` | Toggle scale anchor (car silhouette as size reference) |
| `H` | Toggle depth HUD overlay |
| `X` | Toggle cross-section diagram |
| `B` | Open Bridge Wizard (requires ≥2 nodes) |

Editor selection + editing:

| Key | Action |
|-----|--------|
| `Cmd+A` | Select all centerline nodes |
| `Cmd+C` / `Cmd+V` | Copy / paste mountains |
| `Cmd+Z` / `Cmd+Shift+Z` | Undo / redo |
| `Delete` / `Backspace` | Delete selection (≥6 items → confirm) |
| `[` / `]` | Layer down / up for selected nodes or decoration |

### Multiplayer + sharing
- Server is a stateless WebSocket protobuf relay (`server.ts`, port
  3000, path `/ws`). It forwards player input snapshots and broadcasts
  remote state.
- `T` → Track Manager → Share generates a server-hosted shareable URL
  (`?track=<id>`). Recipients bootstrap the bundle on first load and
  it's cached locally.

### Debug & diagnostics
- `?debug=1` opens the JSONL live-debug event stream; events include
  `jitterMark` (J), `perfFrame`, `compositeBreakdown`, `fadeChange`,
  `mountainPerf`, plus user labels via `window.debugLabel('...')`.
- `J` dumps the rolling 64-frame jitter ring buffer (timing + camera +
  car state) — works without `?debug=1`.
- Day-cycle debug HUD (with `?debug=1`) shows sun position + shadow
  strength.

## Project layout pointers

- `src/Game.ts` — top-level game loop wiring
- `src/components/Player/` — car physics + render
- `src/race/` — lap counting + layer transitions
- `src/render/` — WorldRenderer + per-feature renderers (shadows,
  trails-on-ramps GL, decorations, background)
- `src/mode/EditorManager.ts` — editor tools + hotkeys + state
- `src/editor/` — editor data model (centerline, mountains, bridges,
  background layers)
- `src/net/` — WebSocket protocol, interpolation, track sharing
- `src/trails/`, `src/particles/`, `src/lighting/` — visual systems
- `server.ts` — multiplayer relay
- `agent-docs/` — epic + story tracking, findings, patches log,
  self-ratings. Read `agent-docs/EPICS.md` for the macro roadmap.

## Workflow

This repo enforces a story-driven workflow. Any code change should
route through:

- `/patch <description>` — small, one-commit fixes; appended to
  `agent-docs/PATCHES.md`
- `/epic-start <epic>` — multi-story work; gated by `/self-rate` at
  completion

See `CLAUDE.md` for the full conventions.
