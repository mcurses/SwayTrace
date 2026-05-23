# E13 — Per-Layer Trails

Split the single trails TiledCanvas into one per layer so the bridge alpha
fade (E11.1) doesn't fight the trails-wash overpaint. Today the wash bakes
the full track (incl. opaque bridge) into the single trails canvas; over
time the trails layer becomes opaque enough to undo the per-frame bridge
fade. Per-layer trails canvases, each washed with their own layer
surface, fix this without changing how trails look.

**Hard constraint** (from user): the wash must remain uniform across the
track within each layer — no hard cuts, no areas washed faster than
others, no regression to how cool the existing trail look feels.

## Story 13.1 — Trail emissions carry their layer

- [x] TrailEmitter / Trail / TrailStamp data structures include a `layer: number` field.
- [x] When emitting a stamp, the emitter reads `car.layer` and writes it on the stamp.
- [x] No backward-compat shim — layer is required. (Network: protobuf default 0 covers older clients gracefully.)

## Story 13.2 — Per-layer trails canvases

- [x] Game holds `trailsByLayer: Map<number, TiledCanvas>` instead of a single `trails`.
- [x] Canvases created lazily on first emission for a layer (matches the existing trails dims). `getTrailsForLayer(layer)` is the factory.
- [x] Each trail stamp paints onto the canvas matching the stamp's layer (WorldRenderer routes via `stamp.layer`).
- [x] When the track changes (new map size), all per-layer trails canvases are reinitialized (cleared in `applyMapSize`; lazy recreated at next emission).

## Story 13.3 — Per-layer trails wash

- [x] The trails-overdraw counter still fires every 200 frames.
- [x] On fire: for each layer L that has a trails canvas, `trailsByLayer.get(L).overlayImage(trackLayerCanvases.get(L), 0.1)`.
- [x] Wash within each layer remains uniform — same mechanism as before, just scoped to one layer at a time.
- [x] No layer is washed more often or differently than others.

## Story 13.4 — Layered trail rendering in WorldRenderer

- [x] WorldRenderer.compositeTrack iterates layers ascending. For each layer L: draw layer surface canvas (with current alpha logic), then draw `trailsByLayer.get(L)` (full alpha) before moving to the next layer.
- [x] Trails on layer N are covered by layer M > N when M is opaque, and revealed when M fades for the under-bridge case (alpha applies to surface, trails of the same layer render in the same pass).
- [x] Local player car render (existing pass) continues to draw on top of everything.
- [x] Manual verify: trails on the bridge are only visible when the player is on the bridge (or when the bridge fades for the under-pass case). Trails on the under-road are always visible. The "cool fading trails" look is preserved within each layer. *(awaiting user run)*
