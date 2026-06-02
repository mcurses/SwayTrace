# E34 — Track.ts split

Status: 🔵 In Progress (2026-06-02)

## Why

`src/components/Playfield/Track.ts` is 1572 LOC and conflates six
subsystems (lighting bake, terrain blobs, layer geometry, geometry
queries, render state, street lamps). Two-agent plan converged on
this split. Pick this first because it has the fewest cross-file
dependencies and stabilises the lit-canvas contract that E35 needs.

## Locked design

- Each module owns its state + methods; Track becomes a facade with
  `this.lighting`, `this.terrain`, etc.
- `HEIGHT_PER_LAYER` and other shared constants move to a single
  `src/render/geometry.ts` first (S34.0).
- Pure code moves only — no behavior change per move.

## Out of scope

- Editor-side track manipulation (E37).
- Track loader / lifecycle (E36).

---

## S34.0 — Shared geometry constants

New `src/render/geometry.ts` exporting `HEIGHT_PER_LAYER`, the
shadow-projection helper if shared, and any other constants currently
duplicated between WorldRenderer + Track + PointLightGL.

- [x] One source of truth for `HEIGHT_PER_LAYER`.
- [x] Build + typecheck clean.

## S34.1 — TrackGeometryQueries (pure helpers)

Extract `getWallHit`, `distanceToLayerChunks`, `closestPointOnLine`,
`computeSignedArea` → `src/components/Playfield/trackGeometryQueries.ts`
as pure functions. Track calls them directly.

- [x] New module + tests for the pure helpers.
- [x] Build + typecheck + tests clean.

## S34.2 — TrackLayerGeometry

Extract `extraLayers`, `extraBoundariesForRender` family, `geoLayerAt`,
`isUnderRealBridgeCrossing`, `signedDistanceToBridgeAt` to
`src/components/Playfield/TrackLayerGeometry.ts`. Track gets a
`this.layerGeometry` accessor.

- [x] All chunked-track collision queries delegate.
- [x] Existing chunked-track tests still pass.

## S34.3 — TrackStreetLamps

Extract `streetLamps`, `STREET_LAMP_SPACING`, `rebuildStreetLamps`
→ `src/components/Playfield/TrackStreetLamps.ts`. Track delegates;
checkpoint changes notify the lamp module.

- [x] Lamps still appear at correct positions on chunked tracks.

## S34.4 — TrackRenderState

Extract centerline + ramp polygons + smooth path cache + road grain
→ `src/components/Playfield/TrackRenderState.ts`.

- [x] Road grain renders unchanged.

## S34.5 — TrackTerrainFeatures

Extract `terrainFeatures` cache + mountain blobs compute
→ `src/components/Playfield/TrackTerrainFeatures.ts`.

- [x] Mountains still render unchanged.

## S34.6 — TrackLightingBake (last)

Extract the lighting bake + per-layer canvas cache + masking
→ `src/components/Playfield/TrackLightingBake.ts`. Track exposes
`this.lighting.bake(...)` and `this.lighting.getCanvasForLayer(L)`.

- [x] Lighting bake produces identical output.
- [x] Lit canvas contract is documented (it's what E35 will consume).

## S34.7 — Verify + self-rate

- [x] Track.ts under 600 LOC.
- [x] Build + typecheck clean, test baseline match.
- [x] Live drive past a lit area — no visual regression.
