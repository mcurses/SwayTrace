# E18 — Ramps as first-class racing surface

User ask (2026-05-24): ramps need to feel like ramps. Today the car
instantly snaps from one layer's render scale to the next when it
crosses the seam — there's no visual sense of "climbing". The user
wants smooth scaling and an editable ramp length. The "portal" seam
kind is being retired — every layer transition is now a ramp.

## Locked decisions (2026-05-24)

- **MVP scope** = 18.1 + 18.2 only. Quad-warp ramp surface (was 18.3)
  is deferred to a follow-up epic.
- **What scales** = only the car sprite. World / camera stay flat.
- **Down-ramps** = symmetric. The same lerp domain that grows the car
  going up shrinks it going down (`lerp(fromLayer, toLayer, t)` works
  in both directions because `apply()` swaps the layers when the car
  backtracks).
- **Portals are gone**. Existing data with `kind: 'portal'` is treated
  as a ramp at runtime; the field stays on the type for one release as
  a vestigial no-op then gets removed in a cleanup patch.
- **Default ramp length** = current behaviour (≈ 0.5 of the segment
  arc on each side of the seam). Editing it is the new affordance.

## How layer transitions work today

- A `LayerTransition` is a polygon (world units, computed by the
  chunker at track-build time) sitting between two adjacent
  same-arc segments on different layers. Lives in `src/race/
  LayerTransitionController.ts`.
- Each frame, `LayerTransitionController.apply(car)` checks whether
  the car is inside any transition polygon. If yes and the car's
  previous `layer` matches `fromLayer`, it sets `car.layer = toLayer`
  in one frame — an instant integer swap.
- `WorldRenderer` reads `car.layer` (integer) and computes the car's
  render scale via the perspective formula `factor = H / (H − L)`
  with `H = 20` (line 537). That's why crossing a seam looks like a
  hard scale jump: the integer changed in one frame.
- Per-layer track canvases are also drawn at integer-layer factors,
  so the road's apparent size only changes when *the car* changes
  layer (not when the car traverses the ramp arc).

## Story 18.1 — Smooth per-frame car render scale across the ramp arc

The smallest possible change that fixes "instant snap" → "gradual
climb." Add a fractional `renderLayer: number` on `Car` that lerps
from `fromLayer` to `toLayer` while the car is inside a ramp
transition polygon, driven by the car's progress along the polygon's
ramp axis. `car.layer` (integer) stays authoritative for collision
and state; only `renderLayer` feeds the perspective scale.

- [x] `Car` grows a `renderLayer: number` field initialised to
  `layer` so cars not on ramps still scale exactly as today.
- [x] `LayerTransitionController.apply()` computes geometric
  progress `t ∈ [0, 1]` along the polygon's long axis (midpoint
  of v0,v3 → midpoint of v1,v2 — the prev→next side direction
  set up by `buildSeamPolygon`) and writes
  `car.renderLayer = lerp(fromLayer, toLayer, t)`. Direction is
  encoded in `t`, so backtracking just produces a descending
  sequence — no extra branch needed.
- [x] When NOT inside any transition, `car.renderLayer` snaps to
  `car.layer` so the value stays well-defined for one-shot reads.
- [x] `WorldRenderer.draw` reads `car.renderLayer ?? car.layer`
  for the per-car scale factor. Other readers of `car.layer`
  (LapCounter, collision) are unchanged.
- [x] Jest tests in `LayerTransitionController.test.ts` cover:
  snap-when-outside, halfway lerp, monotonic growth forward,
  monotonic descent on backtrack. 145 passing (was 141 baseline).

## Story 18.2 — Editable ramp length (rampLengthFraction)

Length = how far before/after the seam the ramp polygon extends.
Longer polygon = the 18.1 lerp has more space to play out = gradual
climb. Shorter = punchy. Default value matches today's behaviour
(`0.5`), so existing tracks look identical unless the user touches
the slider.

- [x] `SeamOverride` grows `rampLengthFraction?: number` (range
  `[0, 1]`, default `0.5`).
- [x] `chunkByLayer` reads the per-seam fraction and elongates /
  shortens the polygon accordingly. Implementation: baseline
  `seamDepth = halfWidth * 0.8`; per-seam `seamDepth = baseline *
  fraction` (so fraction=0.5 reproduces today's `halfWidth * 0.4`).
- [x] React `NodePanel` renders a `Slider` labeled "Ramp length"
  `[0, 1]` step `0.05` whenever the selected node is a layer-change
  seam.
- [x] Slider drag commits one history entry per change (existing
  pattern in EditorManager; same as the launch-velocity slider).
- [x] Bundle save / load round-trips the field via SeamOverride's
  existing serialization path; missing → `0.5` at runtime.
- [x] Jest: `LayerChunker.test.ts` "E18.2: applies
  SeamOverride.rampLengthFraction" asserts polygon long-axis
  length scales with the fraction.

## Story 18.3 — Portal retirement + persistence

The user said "nuke the portal concept for now — everything is a
ramp." This story handles the cleanup so 18.1 + 18.2 don't need to
branch on kind.

- [x] Runtime: `LayerTransitionController` treats every transition
  as a ramp. The integer `car.layer` swap still happens at polygon
  entry (so collision/state stay correct); the 18.1 `renderLayer`
  lerp runs for *every* seam regardless of `kind`. Verified by a
  new test that asserts a `kind: 'portal'` transition produces the
  same smooth-lerp + integer-swap behaviour as a ramp.
- [x] React `NodePanel`'s seam panel drops the kind dropdown and
  shows only the ramp length slider + launch ZVel.
- [x] `SeamOverride.kind` flagged `@deprecated` in the type. Field
  stays for one release so existing bundles round-trip; will be
  removed in a follow-up cleanup patch.
- [x] `onSeamKindChange` callback removed from `EditorUICallbacks`
  and its wiring in EditorManager.
- [x] `LayerChunker` defaults new auto-transitions to
  `kind: 'ramp'` (was `'portal'`) so new data uses the semantic
  value going forward.
- [x] `TrackBundle` save preserves `rampLengthFraction` per seam
  via the existing `seamOverrides` round-trip.
- [x] Bundle load: missing `rampLengthFraction` → default `0.5`.
  Existing bundles with `kind: 'portal'` load fine — the field is
  just unused.

## Deferred (post-MVP follow-up epic)

- **Quad-warp ramp surface**: visibly tilting the asphalt via a
  four-corner-pinned warp + tessellated trapezoid render. Was
  story 18.3 in the original draft; deferred per user pick after
  18.1 + 18.2 ship and we can feel whether the smooth scale alone
  is enough payoff.

## Out of scope (this epic)

- Real 3D height-mapped geometry — we're 2.5D.
- Physics changes — cars stay on the 2D collision plane; only the
  *visual* scale changes.
- Camera tilt or zoom changes — only the car sprite scales (per
  user pick "2a"). World stays flat.
- Quad-warp ramp surface (see Deferred above).
- Removing the `SeamOverride.kind` field — kept one release as
  vestigial, cleanup patch handles deletion.

## Findings reference

- `src/race/LayerTransitionController.ts` — owns ramp polygons and
  the integer-snap currently in production. 18.1 hooks in here.
- `src/render/WorldRenderer.ts:534-549` — car scale render. 18.1
  swaps `car.layer` → `car.renderLayer` at line 536.
- `src/editor/LayerChunker.ts` — `buildSeamPolygon` + the chunker
  call site set polygon length; 18.2 multiplies in the fraction.
- `src/editor/EditorState.ts:107-111` — `SeamOverride` shape; 18.2
  / 18.3 add fields here.
- `src/editor/react/Inspector.tsx` `NodePanel` — slider lives here.
- `src/components/Playfield/Track.ts:469+` `drawLayer` — quad-warp
  tessellation injected here for ramp chunks.
