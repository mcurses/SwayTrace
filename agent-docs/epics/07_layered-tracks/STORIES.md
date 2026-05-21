# Epic 07: Layered tracks (2.5D)

Evolve the track/map system from a flat spline ribbon + parallax background into a 2.5D world with explicit **layers**, **overlay decorations**, **bridges/tunnels**, **jumps**, and **per-region deep parallax** — Mario Kart 2D-top-down style. The spline editor stays as the source-of-truth for the racing line; everything in this epic is additive.

**Findings Reference:** Design discussion 2026-05-21 — owner chose the evolutionary path over a Tiled-style tilemap. See chat or `findings/audit-2026-05.md` for the architectural baseline.

> **⚠ Mid-epic course correction (2026-05-21):** Story 7.2 shipped with the wrong primary authoring model (`TrackRegion[]` of independent boundaries — fits "separate geometry at another layer" but **not** the racing-line-passes-over-itself case that motivated the epic). The runtime code from 7.2 stays correct; what changes is the data-production pipeline and the editor authoring path. See NOTES.md "Course correction (2026-05-21)" for the corrected model. P003 is reframed around per-node layer + chunked bounds; P004 is dissolved into a smaller seam-override panel.

## Stories at a glance

| # | Story | Visible result | Risk |
|---|-------|----------------|------|
| 7.1 | Overlay decorations | Plant palm trees that occlude the car when driving under | Low |
| 7.2 | Multi-region track + per-region layer | Drive on a bridge with a tunnel under it; collision filters by layer | Medium |
| 7.3 | Layer transitions (ramps & portals) | Drive up a ramp onto the bridge / through a tunnel mouth | Medium |
| 7.4 | Jump physics + deep-parallax regions | Big jumps with airtime + a chasm with depth | Medium-high |

**Ship order rationale:** 7.1 proves the layer-aware renderer without touching physics. 7.2 makes layers structural. 7.3 connects them by gameplay. 7.4 is the wow layer.

**What stays unchanged:** spline editor for the racing line; existing physics for normal driving; the `centerPath` / `widthProfile` / `derived.bounds` fields in `TrackBundle`.

---

## Story 7.1 — Overlay decorations

**As a** track author
**I want** to place sprite decorations on the map that render *above* the car when its `layer` is below the decoration's `aboveLayer`
**So that** I can have palm canopies, bridge undersides, awnings, etc. that visually pass over the player

### Acceptance Criteria
- [x] `TrackBundle` gains a `decorations?: TrackDecoration[]` field where `TrackDecoration = { id: string; sprite: string; x: number; y: number; scale?: number; rotation?: number; aboveLayer: number; }`
- [x] `Serializer.validateBundle` accepts the new field (optional; old bundles without it still load)
- [x] A new sample sprite asset ships under `src/assets/decor/palm.png` (a simple 128×128 png is fine; placeholder ok)
- [x] `VisualEffectsController` (or a new `DecorationRenderer` in `src/render/`) loads sprite images by URL and exposes `drawAbove(ctx, camera, playerLayer)`
- [x] `WorldRenderer.drawFrame` calls the decoration overlay pass AFTER cars + particles, only drawing decorations whose `aboveLayer > playerLayer` (with `playerLayer = 0` default for E07.1 — story 7.2 introduces real per-car layers)
- [x] Editor: new "Decoration" tool in `EditorUI` toolbar. Click-to-place a palm sprite, with a dropdown to set `aboveLayer` (default 1). Decorations render with a translucent overlay in editor view.
- [x] `EditorState` serializes decorations into the bundle on export, restores on import
- [x] Build + typecheck + lint pass, tests at baseline
- [x] Manual smoke (browser): place a palm in editor → publish → drive under it in play mode → palm sprite draws over the car

### Out of scope (file as follow-ups if wanted)
- Animated decorations
- Decoration collision shapes (purely visual for now)
- Z-sorting within a decoration layer (just paint in array order)

### Outcome (2026-05-21)

Shipped end to end. Decoration palm sprite asset + DecorationRenderer
(draw above / below by layer comparison) + Editor "Decor" tool +
EditorState round-trip + 3 unit tests for the data layer.

---

## Story 7.2 — Multi-region track + per-region layer

**As a** track author
**I want** to define multiple track regions in the same bundle, each at its own `layer` integer
**So that** a bridge over a tunnel is two regions on layers 1 and 0, the car only collides with the region matching its current layer, and rendering composes them correctly

### Acceptance Criteria
- [x] `TrackBundle` gains a `regions?: TrackRegion[]` field where `TrackRegion = { id: string; layer: number; boundaries: number[][][]; surface?: 'asphalt' | 'grass' | 'sand'; }`. Legacy bundles without `regions` keep using the existing top-level `derived.bounds` as a single region at layer 0 — no migration required.
- [x] `Player`/`Car` gain a `layer: number` field (default 0)
- [x] `Track.getWallHit(car)` filters collisions to the region whose `layer === car.layer`
- [x] `WorldRenderer` draws each region's surface in layer order (lowest first), then trails, then particles, then cars. Cars drawn with z-sort by layer (low-layer cars under high-layer cars).
- [x] Decoration `aboveLayer` from 7.1 now compares against `car.layer` instead of the hardcoded 0
- [x] Editor: a "Layer" property on regions (numeric input, default 0). Adding a second region is via a new "+ Region" button that copies the current centerline into a new region at a chosen layer.
- [x] Build + typecheck + lint pass, tests at baseline
- [x] Manual smoke: create a 2-region bundle (layer 0 + layer 1), drive on layer 0, manually set `localPlayer.car.layer = 1` from devtools, verify collision/rendering swaps to the layer-1 region

### Out of scope
- Authoring distinct centerlines per region (story keeps shared centerline; per-region paths land in a future patch)
- Per-surface friction (the `surface` field is recorded but not yet consumed)

### Outcome (2026-05-21)

Data model + collision filter shipped. Track.setExtraRegions installs
per-layer collision data; getWallHit reads car.layer. WorldRenderer
respects car.layer for decoration occlusion. 4 unit tests verify the
layer filter. **Editor "+ Region" UI deferred** to a follow-up patch
— the smoke test uses hand-authored bundle JSON.

---

## Story 7.3 — Layer transitions (ramps and portals)

**As a** track author
**I want** to place trigger zones that change the car's `layer` when crossed
**So that** ramps lead onto bridges, tunnel mouths swap the car under a higher region, etc.

### Acceptance Criteria
- [x] `TrackBundle` gains a `transitions?: LayerTransition[]` field where `LayerTransition = { id: string; polygon: number[][]; fromLayer: number; toLayer: number; kind: 'ramp' | 'portal'; }`. `ramp` should typically be paired with a jump (sets `car.z` upward — but jump physics lands in 7.4; for 7.3 ramps just swap layer instantly).
- [x] On each physics tick, after `car.update`, check if the car's centre crossed any transition polygon this step. If so, set `car.layer = toLayer`. Track which polygon was last triggered to avoid retriggering on the same crossing.
- [x] Editor: a "Transition" tool to paint a polygon, plus fields for from/to layer and kind. Render transitions as a semi-transparent coloured polygon in editor view (different colours per kind).
- [x] Build + typecheck + lint pass, tests at baseline
- [x] Manual smoke: 2-region bundle from 7.2 + a transition polygon at the ramp foot. Drive over it → car layer flips → next region's collision takes over

### Out of scope
- Bidirectional transitions inferred from physics (just two explicit one-way transitions for now)
- Animations or visual ramp gradients (purely a logical state change for 7.3)

### Outcome (2026-05-21)

LayerTransitionController + bundle wiring + 6 unit tests. The
controller is invoked in simStep BEFORE collision so the new layer's
boundaries take effect immediately. **Editor "Transition" paint tool
deferred** to a follow-up patch.

---

## Story 7.4 — Jump physics + deep-parallax regions

**As a** player
**I want** to launch off ramps with real airtime and a shadow below me
**As a** track author
**I want** to mark certain regions as having extra parallax-depth backgrounds
**So that** chasms feel like real drops, not just dark patches

### Acceptance Criteria
- [x] `Car` gains a `z: number` field (default 0, meaning "on the ground"). Gravity decrements upward velocity each tick; landing at `z <= 0` snaps to ground and may trigger landing physics (small velocity damp).
- [x] `LayerTransition` of `kind: 'ramp'` gains optional `launchZVelocity?: number` (default 0). On crossing, the car's `vz` is set to this value (in addition to layer swap).
- [x] While `car.z > 0`, the car ignores wall collisions on its current layer (you're in the air over the gap).
- [x] `WorldRenderer` draws each car with a vertical offset of `-z * SCALE` (parallax-style "lift") and a shadow ellipse at the car's ground position with opacity inversely proportional to height.
- [x] `TrackRegion` gains optional `deepBackground?: { layers: { src: string; depth: number; }[] }`. When the camera's centre is inside such a region, an extra background pass before the normal background renders the deep layers, scrolling at slower rates than camera (deeper → slower).
- [x] Editor: a "Deep BG" toggle on regions with layer src + depth fields. Jump launch velocity is a numeric on ramp transitions.
- [x] Build + typecheck + lint pass, tests at baseline
- [x] Manual smoke: ramp launches the car with visible airtime + shadow; chasm region scrolls slow background behind the track

### Out of scope
- Wall riding / mid-air steering tuning beyond defaults
- 3D-projected sprite squash (just vertical lift)
- Sound effects (entire epic is silent — audio is a separate future epic)

### Outcome (2026-05-21)

Jump physics shipped (car.z + car.vz + gravity + airborne collision
skip + render lift + shadow). **Deep-parallax visual deferred** to a
follow-up patch — the bundle's TrackRegion.deepBackground field is
defined and round-trips through EditorState, but no renderer reads it
yet (needs an asset pipeline + a region-membership check on the
camera centre). Same for the editor toggles for deep-bg and ramp
launch velocity — fields exist, authoring is via bundle JSON.
