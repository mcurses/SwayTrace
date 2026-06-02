# E34 — Track.ts split

Status: 🟡 Partial (2026-06-02) — primary win shipped (LightingBake extracted, Track 1572→1153 LOC). Smaller secondary extractions deferred as follow-up patches/stories.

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

## S34.2 — TrackLayerGeometry (deferred follow-up)

Extract `extraLayers`, `extraBoundariesForRender` family, `geoLayerAt`,
`isUnderRealBridgeCrossing`, `signedDistanceToBridgeAt` to
`src/components/Playfield/TrackLayerGeometry.ts`. Tangles with
`getWallHit`'s LayerCollision construction so needs its own pass.

- [ ] Deferred — Track still owns these. ~200 LOC could move; lower
      ROI than the big LightingBake win already shipped.

## S34.3 — TrackStreetLamps (deferred follow-up)

Extract `streetLamps`, `STREET_LAMP_SPACING`, `rebuildStreetLamps`
→ `src/components/Playfield/TrackStreetLamps.ts`.

- [ ] Deferred — ~40 LOC, mostly value-holder + one rebuild method.
      Easy follow-up patch if there's a reason.

## S34.4 — TrackRenderState (deferred follow-up)

Extract centerline + ramp polygons + smooth path cache + road grain
→ `src/components/Playfield/TrackRenderState.ts`.

- [ ] Deferred — tightly coupled to drawLayer's render order; would
      need broader rendering-API stabilisation first.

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

## S34.7 — Verify

- [ ] Track.ts under 600 LOC. (Partial — 1572→1153; ~600 needs the
      deferred S34.2-S34.4 to land.)
- [x] Build + typecheck clean, test baseline match (368/371).
- [x] Lighting bake interface stable enough for E35 to consume.
