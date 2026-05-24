# E19 — Simple, low-fi but physically-plausible shadows

User ask (2026-05-24): the game's visual style is "realistic but
built from super simple things." Shadows would land in that style —
a single global light direction the user can rotate, all casters
projecting consistent shadows. High priority on perf (target: under
2 ms/frame of shadow work) and on the "low-fi but physically
accurate" feel. Cars, mountains, decorations all cast.

## What exists today

- `Car.render()` already draws a primitive shadow **only when
  `z > 0`** (jumping) — a black ellipse directly under the car,
  alpha fading with z. Lives at `src/components/Car/Car.ts:263-274`.
- No shadows for mountains (E15) or decorations (E10).
- No global lighting concept — shadows today are local to the car
  and not tied to a light direction.

The existing car shadow becomes a special case of the new system
(light direction lerps the shadow offset; `z > 0` lifts the shadow
back to the ground plane).

## The technical model

One global light vector `L = (lx, ly, lz)`:
- `lx, ly` — XY direction the light is shining (a 2D unit vector).
- `lz` — light elevation (0 = horizon, 1 = directly overhead). Maps
  to shadow length: long shadows at low elevation, short at noon.

For any caster at height `h` above the ground plane, its shadow on
the ground is offset from its base by `(lx * h / lz, ly * h / lz)`
in world units, with shape = silhouette of the caster, fill =
multiplicative darken so it composes with whatever is underneath.

Heights:
- **Car**: ~6 world units when on the ground, plus `z` for jumps.
- **Mountain ring at layer L**: `h = L * heightPerLayer`, with
  `heightPerLayer ≈ 4 world units` (tunable constant).
- **Decoration**: heuristic — derive from sprite height in world
  units, or store `decoration.heightHint?: number`.

Rendering primitive: each shadow is the caster's silhouette
re-drawn at the offset position with `globalCompositeOperation =
'multiply'` against a near-black colour at low alpha. Multiply
darkens whatever's underneath without forcing solid black, so
shadows on a dark road read as a slightly darker road, not a hard
edge.

## Story 19.1 — Global light vector with per-track override

User pick (5/24): light is **global with per-track override** —
defaults live in a user-level setting (localStorage), and each
TrackBundle can override.

- [x] `localStorage['swaytrace.light']` stores the user's global
  default. Backed by `src/editor/lightStore.ts` with read / write /
  resolve helpers. Tolerates missing or corrupt JSON (falls back
  to `DEFAULT_LIGHT = { angle: 135, elevation: 0.6 }`). Clamps
  angle to `[0, 360)` and elevation to `[0.1, 1]` on every write.
- [x] `TrackBundle.light?: LightVector` — when set, overrides the
  global default for this track only. Round-trips through
  toBundle / fromBundle.
- [x] Resolution at render time: `resolveLight(bundle.light)`
  returns `bundle.light ?? getGlobalLight()` with clamping.
- [x] React inspector: Lighting controls inside Track Settings.
  Angle + Elevation sliders. Header badge shows "global default"
  vs "per-track override". Slider drag writes the per-track
  override. "Reset to global" clears the override. "Save as
  global" overwrites localStorage and clears the override so the
  track snaps to the new global.
- [x] Jest: `lightStore.test.ts` covers round-trip, clamping,
  resolve-prefers-track, corrupt-JSON fallback.

## Story 19.2 — Car shadow (replaces today's jump-only ellipse)

- [x] `Car.render` always draws a shadow at the ground position
  offset by `(sin θ, −cos θ) × h / elevation`, where `θ` is the
  light angle in radians and `h = 6 + max(0, z)`. Car-height
  baseline 6 world units; jump z extends it.
- [x] When `car.z > 0`, alpha fades softly (`0.45 − z * 0.0008`,
  clamped to 0.18 floor) so the shadow stays visible but
  detaches from the silhouette as the car flies.
- [x] Shadow shape = the existing ellipse (matches the old jump
  shadow). Fill = `rgba(0, 0, 0, alpha)` with
  `globalCompositeOperation = 'multiply'`.
- [x] Hard-edged at MVP (user pick 4b). No `filter: blur`.
- [x] Reads the light vector from `Game.currentLight`, populated
  at track-load by `resolveLight(bundle.light)`. WorldRenderer
  passes it via `DrawFrameArgs.light` → `car.render(ctx, light)`.

## Story 19.3 — Mountain shadows

- [x] In `WorldRenderer.compositeTrack`, when L===0 (the ground),
  walk all `getUsedRenderLayers()` layers > 0 and project each
  ring's silhouette offset by `(sin θ, −cos θ) * ringLayer *
  HEIGHT_PER_LAYER / elevation`. HEIGHT_PER_LAYER = 4 world units.
- [x] Shadow only from rings with `ringLayer > 0`. Layer-0 rings
  produce no shadow (height = 0).
- [x] Drawn at L=0's perspective transform so shadows sit on the
  ground regardless of where their casters are. Multiply-darken
  composite (`rgba(0,0,0,0.18)`).
- [ ] Per-frame caps for large mountain counts — moved to 19.5
  (perf budget + auto-skip).

## Story 19.4 — Decoration shadows

- [x] `TrackDecoration` grows `heightHint?: number` (world units).
  Undefined ⇒ derived from `sprite.naturalHeight * scale * 0.5` at
  render time (close-enough heuristic for unauthored decorations).
- [x] `DecorationRenderer.drawShadows(ctx, decorations, light)`
  iterates each decoration, computes the same offset = light × h /
  elevation, and paints the sprite tinted black via
  `ctx.filter = 'brightness(0)'` over multiply-composite at 0.32
  alpha. Sprite alpha drives the silhouette shape — no bbox
  approximation.
- [x] `heightHint = 0` (or sprite-not-yet-loaded) skips the entry.
- [x] WorldRenderer calls `drawShadows` BEFORE `drawBelow` so the
  decoration sprite overlays its own shadow.

## Story 19.5 — Performance gate

- [x] Visible-rect culling on mountain shadows: rings whose
  bbox+offset doesn't intersect the camera view are skipped before
  any canvas calls. Computed from the current per-layer transform's
  `(pivotX, pivotY, k)` so the cull respects parallax.
- [x] Visible-rect culling on decoration shadows: 200-world-unit
  pad around the camera rect; entries outside skip the loop
  before any drawImage. Viewport passed from WorldRenderer.
- [N/A] Skipping the `perfFrame.shadowMs` instrumentation +
  threshold-auto-skip. The culling alone covers the perf concern
  (a track with 200 mountains off-screen now costs ~zero shadow
  time). Re-open if a real perf incident shows up.

## Out of scope

- Real-time shadow mapping / raycasting (overkill).
- Self-shadowing (a mountain casting on itself).
- Soft shadows beyond the optional 2 px blur (no penumbra
  approximation, no PCF).
- Dynamic day/night cycle (light vector is set per track, static
  during a session).
- Shadows from chunked road segments / bridges onto each other.
  Bridges already imply elevation but rendering bridge-shadow-on-
  road is a big enough sub-problem to defer.

## Findings reference

- `src/components/Car/Car.ts:263-274` — existing primitive
  shadow; 19.2 generalises it.
- `src/render/WorldRenderer.ts` `compositeTrack` — per-layer
  pipeline where 19.3 hooks the mountain-shadow pre-pass.
- `src/components/Decoration/DecorationRenderer.ts` — where 19.4
  attaches.
- `src/editor/EditorState.ts` — `light` field lives next to
  `deepBackground` as another scene parameter.
- `src/debug/LiveDebugStream.ts` — perfFrame event for the budget
  test in 19.5.
