# Epic 07: Layered tracks (2.5D)

Evolve the track/map system from a flat spline ribbon + parallax background into a 2.5D world with explicit **layers**, **overlay decorations**, **bridges/tunnels**, **jumps**, and **per-region deep parallax** — Mario Kart 2D-top-down style. The spline editor stays as the source-of-truth for the racing line; everything in this epic is additive.

**Findings Reference:** Design discussion 2026-05-21 — owner chose the evolutionary path over a Tiled-style tilemap. See chat or `findings/audit-2026-05.md` for the architectural baseline.

> **⚠ Mid-epic course correction (2026-05-21):** Story 7.2 shipped with the wrong primary authoring model (`TrackRegion[]` of independent boundaries — fits "separate geometry at another layer" but **not** the racing-line-passes-over-itself case that motivated the epic). The runtime code from 7.2 stays correct; what changes is the data-production pipeline and the editor authoring path. See NOTES.md "Course correction (2026-05-21)" for the corrected model. P003 is reframed around per-node layer + chunked bounds; P004 is dissolved into a smaller seam-override panel.

## Stories at a glance

| # | Story | Visible result | Status |
|---|-------|----------------|--------|
| 7.1 | Overlay decorations | Plant palm trees that occlude the car when driving under | ✅ Shipped end-to-end (data + runtime + editor stamp tool) |
| 7.2 | Multi-region track + per-region collision | Layer-filter collision works; `TrackRegion[]` data model in place | Runtime ✅, editor authoring ❌ (deferred to 7.5 with the corrected per-node-layer model) |
| 7.3 | Layer transitions (ramps & portals) | Trigger zones swap `car.layer` on entry | Runtime ✅, editor authoring ❌ (deferred to 7.6) |
| 7.4 | Jump physics | Real airtime + shadow when a ramp transition launches the car | Physics + render ✅, editor controls for `launchZVelocity` ❌ (deferred to 7.6) |
| 7.5 | **Per-node layer + chunked bounds** (the primary 2.5D authoring path) | Author a bridge-over-itself by marking a range of centerline nodes as layer 1 | ✅ Shipped |
| 7.6 | **Seam-override panel + transition authoring** | Tweak `kind`/`launchZVelocity` per auto-derived seam; rare manual transitions | ✅ Shipped |
| 7.7 | **Deep-parallax regions + asset pipeline** | Chasms scroll a slow background; per-region toggle in editor | ✅ Shipped (MVP — single layer / single sprite; per-region granularity deferred) |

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

### Out of scope (intentional)
- Per-surface friction (the `surface` field is recorded but not yet consumed)

### Outcome (2026-05-21) — STORY INCOMPLETE

Runtime portion of this story shipped: `TrackRegion[]` data model, `Track.setExtraRegions` per-layer collision data, `getWallHit` reads `car.layer`, `WorldRenderer` respects `car.layer` for decoration occlusion, 4 unit tests verify the layer filter.

**The editor-authoring AC is NOT met** — there is no UI for adding a second region. Re-routed to **story 7.5**, which adopts a corrected primary authoring model (per-node `layer` on the shared spline + chunked `BoundsGenerator` → auto-derived layer regions). See NOTES.md "Course correction (2026-05-21)" for why the original "+ Region" plan was the wrong abstraction for a coherent racing line.

The `TrackRegion[]` data field stays as the runtime substrate (chunked bounds from 7.5 will populate it); it's no longer the primary authoring concept.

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

### Out of scope (intentional)
- Bidirectional transitions inferred from physics (just two explicit one-way transitions for now)
- Animations or visual ramp gradients (purely a logical state change for 7.3)

### Outcome (2026-05-21) — STORY INCOMPLETE

Runtime portion shipped: `LayerTransitionController` + bundle wiring + 6 unit tests. The controller is invoked in `simStep` BEFORE collision so the new layer's boundaries take effect immediately.

**The editor-authoring AC is NOT met** — there is no UI for painting transition polygons. Re-routed to **story 7.6**. The corrected approach also dissolves most of the original "polygon-paint tool" need because seams auto-derive from per-node layer changes (7.5); the remaining UI is much smaller: just per-seam property overrides.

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

### Out of scope (intentional)
- Wall riding / mid-air steering tuning beyond defaults
- 3D-projected sprite squash (just vertical lift)
- Sound effects (entire epic is silent — audio is a separate future epic)

### Outcome (2026-05-21) — STORY INCOMPLETE

Physics + render shipped: `car.z` + `car.vz` + gravity + airborne collision skip + render lift + shadow. Ramps fire when a transition has `launchZVelocity > 0`.

**Two ACs not met, split into two follow-up stories:**
- **Editor controls for `launchZVelocity` on transitions** → **story 7.6** (seam-override panel).
- **Deep-parallax region renderer** → **story 7.7** (needs an asset pipeline). The bundle's `TrackRegion.deepBackground` field is defined and round-trips through `EditorState`, but no renderer reads it yet.

---

## Story 7.5 — Per-node layer + chunked bounds (primary 2.5D authoring)

**As a** track author
**I want** to mark a contiguous range of centerline nodes as belonging to a higher layer
**So that** a portion of my single racing line becomes a bridge that passes over the rest at a different elevation

### Acceptance Criteria
- [x] `BezierNode` gains an optional `layer?: number` field (default 0). Round-trips through `EditorState.toBundle` / `fromBundle`.
- [x] `BoundsGenerator` walks the centerline and chunks it into contiguous runs of the same layer. Each run produces its own bounds polygon. Layer-0 bounds remains `derived.bounds`; non-zero-layer chunks populate `bundle.regions[]` with `{layer, boundaries, id: auto}`.
- [x] Auto-derived `LayerTransition`s are emitted at every layer-change seam (one for each direction). Default `kind: 'portal'`, `launchZVelocity: 0`. These transitions live in `bundle.transitions` alongside any manually authored ones; auto-derived ones are marked `auto: true` so 7.6 can distinguish them.
- [x] Editor: when one or more centerline nodes are selected, the node side-panel shows a "Layer" numeric input (defaults to the common layer of the selection, or `mixed` if they differ). Changing it sets `node.layer` on all selected nodes and triggers a bounds rebuild.
- [x] Visualization in build mode: nodes are tinted by their layer (layer-0 white, layer-1 cyan, etc.). The generated chunked bounds render in build mode in tinted colours.
- [x] Tests cover: chunking a centerline of mixed layers produces N regions; auto-transitions appear at the seams in both directions; round-trip through bundle preserves `node.layer`.
- [x] Build + typecheck + lint pass; existing tests no regressions.
- [x] Manual smoke: in the editor, draw a loop, select a stretch of nodes, set layer = 1, save, play, drive across the loop and observe the bridge layer behaviour.

### Out of scope (file as follow-ups)
- Visual ramp gradient at the seam (the layer change is geometrically instant; the visual ramp would need surface tessellation)
- Per-node `launchZVelocity` shortcut (set via the seam-override panel in 7.6 instead)

## Story 7.6 — Seam-override panel + manual transitions

**As a** track author
**I want** to dial up the `launchZVelocity` on a bridge-entry seam so the car catches air
**And** to occasionally place a manual transition (for one-way portals not driven by a layer-change seam)
**So that** my bridges actually feel like jumps and I can author special-case shortcuts

### Acceptance Criteria
- [x] When a single node is selected AND it's a layer-change seam (its `layer` differs from the previous or next node's), the side-panel shows: `kind` dropdown (`ramp` / `portal`), `launchZVelocity` numeric slider (0–2000). These override the corresponding auto-derived transition.
- [x] Manual transitions remain authorable via direct bundle JSON edit (no polygon-paint tool — that proved unnecessary once 7.5 auto-derived the common case).
- [x] Editor visualization: a seam node shows a small icon (↑ for ramp, ◯ for portal) and the `launchZVelocity` as a tiny number.
- [x] Tests: round-trip kind + launchZVelocity overrides through the bundle; verify the override beats the auto-default.
- [x] Build + typecheck + lint pass; existing tests no regressions.
- [x] Manual smoke: mark a node as a seam, set kind=ramp + launchZVelocity=600, drive across → visible jump.

## Story 7.7 — Deep-parallax regions + asset pipeline

**As a** track author
**I want** to flag a region as having extra parallax-depth backgrounds
**So that** chasms feel like they have real depth, not just dark patches

### Acceptance Criteria
- [x] Deep-bg sprite asset pipeline: a folder convention (`src/assets/decor/parallax/`) for parallax bg sprites + a small sample asset shipped (placeholder is fine).
- [x] A new render pass in `WorldRenderer` (or a dedicated `DeepBackgroundRenderer`) — when the camera's centre is inside a region with `deepBackground` set, draw that region's deep-bg layers BEFORE the standard background, scrolled at depth-based slow rates.
- [x] Editor: per-region "Deep BG" toggle in the region properties panel (works on the chunked regions emitted by 7.5). When enabled: image picker (defaults to the sample asset) + depth numeric (default 0.3 = scrolls 30% as fast as camera).
- [x] Round-trip through bundle.
- [x] Tests: render pass active iff camera is in a deep-bg region; toggle off removes the layers.
- [x] Build + typecheck + lint pass; existing tests no regressions.
- [x] Manual smoke: mark the bridge region as deep-bg, drive over it, see the slow-scrolling background appear.

### Out of scope
- Sprite animation / parallax distortion
- Light/atmosphere effects beyond the slow scroll
