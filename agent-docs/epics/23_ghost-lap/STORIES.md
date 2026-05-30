# E23 — Drive against your own best-lap ghost

User ask (2026-05-30): the user remembered building a "drive against
your best lap ghost" feature but couldn't find it. Audit confirmed it
**does not exist** today; what's already in place:

- `PlayerManager.saveBest()` stores `bestLap_ms__<track>__<player>`
  (the lap time in ms) and `bestLap_path__<track>__<player>` (a
  downsampled `[x, y][]` of up to 800 waypoints) per track per player.
  `src/players/PlayerManager.ts:253–263`
- Hotkey `N` already consumes that path to **synthesise a new track**
  from the recorded line. `src/Game.ts:415` → `createTrackFromBestLap`.

So the missing piece is purely the runtime playback: while you drive
your current lap, render a translucent ghost car retracing the saved
best-lap path at the same pace.

## Locked design choices

| Decision | Value |
|---|---|
| Source data | The existing `bestLap_path` (+ `bestLap_ms`). No schema bump in v1 — derive timing + heading on the fly so currently-stored PBs immediately get a ghost. Story 23.5 (optional polish) introduces an extended schema with per-tick `{x, y, t, a}` for pixel-accurate replay. |
| Pacing | Assume waypoints are uniformly time-spaced. ms-per-waypoint = `bestLap_ms / (waypoints - 1)`. The lap clock starts at start-line crossing; ghost position = lerp between the two waypoints bracketing the current lap time. |
| Heading | Derived from `atan2(p[i+1].y - p[i].y, p[i+1].x - p[i].x)`. Smoothing optional (1-frame EMA). |
| Layer (2.5D) | v1: ghost always draws at the local player's current `renderLayer`. Per-tick ghost layer is part of the extended schema (story 23.5). |
| Rendering | Translucent car silhouette (alpha ~0.45) in the player's own colour with a thin contrast outline. Drawn in `WorldRenderer` after the local player so the alpha blends over the road but not over the live car. |
| Toggle | URL param `?ghost=1` opt-in for v1 (mirrors `?collectibles=1`), plus an in-game hotkey `G` to toggle once enabled. Default OFF so existing users don't get a surprise ghost. |
| Multiplayer | Ghost is a purely local visual — never networked. Each player only sees their own ghost. |
| Restart on new PB | When the lap counter records a new best, the active ghost finishes its current loop and the next lap reads the freshly-saved path. |
| Fallback | No `bestLap_path` for the current track → ghost hidden, no error. |

## Stories

### 23.1 Replay model — pure function from saved waypoints

**Goal:** a pure module that, given a saved `bestLap_path` + `bestLap_ms`
and a current lap-clock (ms since start-line), returns the ghost's
interpolated `{x, y, angle}`.

ACs:
- [ ] New module `src/race/GhostReplay.ts` exporting:
  - `interface GhostFrame { x: number; y: number; angle: number }`
  - `buildReplay(path: [number, number][], lapMs: number): GhostReplay`
    that returns a handle with:
    - `sample(lapClockMs: number): GhostFrame`
    - `getTotalMs(): number`
    - `getWaypointCount(): number`
- Behaviour:
  - [ ] `sample(0)` returns the first waypoint with angle pointing toward the second.
  - [ ] `sample(lapMs)` returns the last waypoint with angle from second-to-last → last.
  - [ ] `sample(lapMs / 2)` returns a point ≈ halfway through the path (within one waypoint's worth of lerp).
  - [ ] `sample(lapClock > lapMs)` clamps to the end (does not wrap; the new ghost is created fresh per lap).
  - [ ] Degenerate paths (0 or 1 waypoint) return the single waypoint with angle 0, no crash.
- [ ] Pure module, no DOM, no localStorage access, fully unit-tested. ≥6 Jest tests covering the cases above.

### 23.2 Ghost wiring — runtime feature flag + GhostController

**Goal:** stand up the lifecycle. Read the URL flag, build the replay
handle on track-load, drive it forward each frame, expose a single
"current ghost frame or null" getter to the renderer.

ACs:
- [ ] URL param `?ghost=1` flips a `GHOST_ENABLED` constant in `src/config/featureFlags.ts` (new file if needed, or co-locate with the other URL flags).
- [ ] Hotkey `G` toggles a runtime `ghostVisible` boolean while playing (writes to `localStorage` so it survives reloads). Ignored when typing in inputs. Wired in `Game.ts` alongside the other global hotkeys.
- [ ] New `src/race/GhostController.ts`:
  - constructor(playerManager, lapCounter, trackName, playerId)
  - `setActiveLap(lapClockMs)` called every physics tick by Game
  - `getCurrentFrame(): GhostFrame | null` — null when disabled, no PB, or pre-lap
  - rebuilds the replay handle on every `bestLap` update (subscribed via LapCounter callback or polled per-track-load)
- [ ] Reset behaviour: on track switch, on new lap-start (re-sample from t=0), on a fresh PB landing.
- [ ] ≥4 controller tests: enabled+PB present → returns frames; enabled+no PB → null; disabled → null; new PB mid-session → next lap uses the new path.

### 23.3 Ghost renderer — translucent player silhouette

**Goal:** draw the ghost in `WorldRenderer`, picked up via `GhostController.getCurrentFrame()`, using the same sprite + colour as the local player at reduced opacity.

ACs:
- [ ] New private method `WorldRenderer.drawGhost(ctx, ghostFrame, localPlayer, layerAlpha)` that:
  - Skips entirely when `ghostFrame` is null.
  - Draws at the local player's current `renderLayer` parallax factor.
  - Reuses the existing player sprite render path with `globalAlpha = 0.45` and a 2-px contrast stroke around the silhouette so it stays readable on busy backgrounds.
- [ ] Z-order: ghost renders **before** the local player so the live car always wins overlapping pixels; after trails so the ghost sits on top of trail wash.
- [ ] Visual verification: drive a lap, set a PB, drive another lap → the ghost car visibly retraces the saved path at the same pace.
- [ ] Performance: ghost render is one drawImage + one stroke per frame — negligible. Confirm in `compositeBreakdown` if a `ghostMs` field is worth adding (likely not; folded into player-render time).

### 23.4 HUD readout — gap to ghost

**Goal:** small text near the lap timer showing the live time delta
between the player and the ghost ("+0.42" trailing, "-0.18" leading).

ACs:
- [ ] HighscorePanel (or BestLapDisplay) shows a green/red `±mm:ss.mmm` delta when the ghost is active.
- [ ] Delta is computed by comparing the player's distance-along-best-path vs the ghost's; the simpler v1 is to compare elapsed lap time at the player's current waypoint-projection on the best path.
- [ ] Hidden when no ghost is active.
- [ ] ≥2 tests for the projection helper (`distanceAlongPath(currentXY, path)`), edge cases: closest waypoint, exact match, before-first / after-last.

### 23.5 Optional polish — extended schema + per-tick layer

**Goal:** store per-tick `{x, y, t, a, layer}` instead of just `[x, y]`
so the ghost matches the original lap to the frame (rather than
assuming uniform timing) and ramps up the right layer.

ACs:
- [ ] PlayerManager.saveBest() bumps the localStorage key (`bestLap_replay__<track>__<player>`) to the new schema, written alongside the legacy `bestLap_path`.
- [ ] GhostReplay prefers the extended key; falls back to the legacy uniform-spacing replay if only the old key exists.
- [ ] Migration is silent — old PBs keep their less-accurate ghost; new PBs get the high-fidelity one.
- [ ] No new tests required for the migration itself; story 23.1's tests are extended to cover the extended schema.

## Out of scope (v1)

- Sharing ghosts between players (would need server-side replay storage; the existing track-sharing flow could host it later).
- Multiple ghosts at once (e.g., yours + the global #1). Single-ghost only.
- Rewinding / scrubbing the ghost via UI.
- Ghost trails — the ghost is a silhouette only, no trail of its own. (Risk: would clash with the player's trails visually.)

## Critical files

- `src/race/GhostReplay.ts` (new) — story 23.1
- `src/race/GhostController.ts` (new) — story 23.2
- `src/players/PlayerManager.ts` — exposes `getBestPathFor` (already does); story 23.5 extends the save schema
- `src/Game.ts` — story 23.2 wires the controller + `G` hotkey; story 23.3 calls the new renderer
- `src/render/WorldRenderer.ts` — story 23.3 (new `drawGhost` method)
- `src/ui/components/HighscorePanel.tsx` or `BestLapDisplay.tsx` — story 23.4 (delta readout)
- `src/index.html` / featureFlags — story 23.2 URL flag

## Verification

- `?ghost=1` → drive a lap, set a PB, drive again: a translucent car of your colour retraces the saved line at the same pace. Without `?ghost=1`: zero visual change.
- `G` toggles the ghost without reloading.
- No PB on this track → ghost is silently absent.
- New PB mid-session → the next lap's ghost reflects the new path.
- Performance: `perfFrame.composite` stays within the same envelope (ghost render is sub-ms).
- Network: ghost is local-only — remote players never see your ghost, you never see theirs.

## Time estimate

- **Minimum viable (stories 23.1 + 23.2 + 23.3)**: 1–2 hours. Pure replay sampler, controller, render call.
- **Polish-complete (+ 23.4 + 23.5)**: 2–4 hours additional. Delta HUD + per-tick schema migration.

Calibration log says I quote high — assume the MVP lands in well under an hour and the polish in another hour.
