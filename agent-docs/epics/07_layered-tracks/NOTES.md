# Notes — Epic 07: layered-tracks

## Design context (2026-05-21)

Owner picked the evolutionary path over a Tiled-style tilemap. Rationale recap:
- Tiled is great for general 2D maps, but tile grids are bad at smooth racing curves
- The existing spline editor (`EditorState` + `EditorPath` + `BoundsGenerator`) is *better* than Tiled for the racing line itself
- Tiles would shine for decorations / structure / bridges — but a hybrid (spline + Tiled decor) is more moving parts than just extending the bundle
- E07 keeps everything in one JSON bundle, evolves the existing editor

## Architectural shift

The core change is **2D → 2.5D with explicit layers**. Everything in the world (track regions, decorations, cars) gets a `layer: int`. The renderer and physics respect it. There is no "real" Z axis in the simulation except for jumps — and even `z` is purely a vertical render offset, not a coordinate physics integrates over.

```
layer 2 ─ overlay decor (palm canopy, bridge ceiling)
layer 1 ─ bridge surface
layer 0 ─ ground / tunnel floor / chasm floor
layer -1 ─ chasm deep-parallax (visual only)
```

`car.layer` swaps via trigger zones (story 7.3). Render z-orders entities by layer ascending. Collision filters to `region.layer === car.layer`.

## Data-model migration

Bundle additions land in this order so old bundles keep loading:
1. `decorations?: TrackDecoration[]` (7.1) — purely visual
2. `regions?: TrackRegion[]` (7.2) — if absent, use `derived.bounds` as one region at layer 0
3. `transitions?: LayerTransition[]` (7.3) — if absent, no auto-layer-swap
4. `regions[i].deepBackground?` (7.4) — if absent, no extra parallax

Legacy bundles (custom + shared tracks already saved) keep working unchanged. Bumping `bundle.version` is **not** required — every new field is optional with sensible defaults.

## Editor strategy

The current `EditorUI` toolbar is the pen/select/finish trio. Add three more tools across the epic:
- **Decoration** (7.1) — click-stamp sprite + dropdown for sprite kind + numeric `aboveLayer`
- **Region** (7.2) — "+ Region" button copies current centerline into a new region with layer dropdown
- **Transition** (7.3) — paint polygon + from/to layer + kind dropdown + (later) launchZVelocity

Each tool gets its own visualisation in build mode (translucent fill, distinct colour). Play mode renders them with their gameplay semantics, not their editor wireframes.

## Risks & open questions

- **Per-region centerlines**: 7.2 keeps one shared centerline but multiple regions. That's enough for "bridge over tunnel that's geometrically over the same ground", but a real ramp loop needs distinct centerlines per region. Filed as out-of-scope for 7.2; revisit in a follow-up.
- **Camera framing for jumps**: do we zoom out during airtime? Probably no for 7.4 — keep camera behaviour identical, just lift the car sprite.
- **Z + layer interaction**: while `car.z > 0` (in air), collision ignores its current layer. On landing we set `car.layer = onLandingLayer` (the layer the car was heading toward). For 7.4 the ramp's `toLayer` doubles as the landing layer.
- **Decoration sprite pipeline**: simplest path — a `public/decor/` folder with PNGs, referenced by relative URL in `TrackDecoration.sprite`. Editor offers a hardcoded picker for E07; a richer asset manager is a future epic.
- **Test coverage**: this epic adds a lot of authoring + rendering surface that's hard to unit-test. We'll rely on (a) jest tests for the data layer (bundle validation, layer-filter collision logic), and (b) the existing manual smoke check approach for visual features.

## Performance budget

Decoration overlay pass is the only new draw call per frame in story 7.1. Should add ≤ a few ms per frame even with hundreds of decorations. Deep-parallax in 7.4 adds one extra background blit when in a deep-bg region — also cheap.

If performance becomes an issue at high decoration counts, an rbush-based spatial index already exists in the deps; we can prune off-screen decorations cheaply.

## Out of scope for the whole epic

- Animated tiles / decorations
- Audio
- Surface-type friction (the `surface` field is recorded for forward-compat but not yet consumed)
- Multiplayer sync of layer/z state (the existing protobuf snapshot doesn't carry these; if multiplayer reveals layer-desync issues, file a follow-up)
- Procedurally generated levels

## Course correction (2026-05-21) — primary authoring model is per-node layer, not "+ Region"

After story 7.2 shipped, talking through the editor experience surfaced a real architecture mistake in the original story design. The corrected model:

### The two cases

**Case A — same racing line passes over itself (Royal Raceway style).** ONE continuous spline, parts of which sit at different elevations. The driver follows one path; a portion of that path is the bridge. This is the **primary use case** for SwayTrace and was *not* what 7.2's `TrackRegion[]` model was built for.

**Case B — independent geometry at another layer (parking lot, scenery you don't drive on).** Genuinely separate bounds at another layer. 7.2's `TrackRegion[]` is the right abstraction for this case.

### The corrected primary model (replaces the "+ Region" plan)

- `BezierNode` gains an optional `layer?: number` field (default 0). Authoring: select a range of nodes, set their layer to 1 — that stretch is now the bridge.
- `BoundsGenerator` walks the centerline, segments it into contiguous runs of the same layer, and produces ONE bounds polygon per run. The layer-0 bounds is the union of all layer-0 chunks; layer-1 bounds is the union of all layer-1 chunks; etc.
- **Layer transitions are auto-generated** at every layer-change seam (consecutive nodes with different `layer`). Each auto-transition gets a default `kind: 'ramp'` and `launchZVelocity: 0`. The user can override these on the seam (e.g., dial up launch velocity for a jump) or replace with a `portal`.
- The runtime code from 7.2 (`Track.setExtraRegions`, `getWallHit` layer dispatch, `LayerTransitionController`, decoration occlusion via `car.layer`) **stays correct as-is** — collision/render don't care whether regions came from independent bounds or from spline chunking. Only the data-production pipeline changes.

### Implications for the deferred patches

- **P003 reframed** — no "+ Region" button. Instead: a layer selector on selected centerline nodes, plus a chunked `BoundsGenerator` that produces per-layer bounds + auto-derived transitions.
- **P004 mostly dissolves** — manual transition painting is rarely needed because seams auto-derive. Keep a much smaller P004: override-seam properties (kind, launchZVelocity) in the node side-panel when the selected node is a layer-change seam.
- **P005 unchanged** — per-region deep-parallax toggle is independent.

### What about Case B?

The current `TrackRegion[]` data field stays as the path for independent geometry at other layers. It's just not the primary authoring flow — most racing tracks won't need it. If/when someone wants a parking lot at layer -1, the runtime already supports it; authoring would be a separate small tool.

### Cost of leaving 7.2's wrong-shape data in the bundle

Negligible — `TrackRegion[]` is optional and unused by the primary flow. Old bundles loading is unaffected. The chunking pipeline (P003 reframed) writes layer-chunked bounds into the *same* `regions` field, so the runtime doesn't know or care about the source.
