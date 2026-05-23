# E14 — Notes

## Inventory captured 2026-05-23 before strip

Heuristics in `src/render/WorldRenderer.ts:compositeTrack` (lines 152–254):

1. `FADE_START = 200` distance gate (line 153)
2. `MIN_ALPHA = 0.35` floor (line 155)
3. `ALPHA_PER_MS = 0.004` temporal smoothing (line 159)
4. `POST_EXIT_SUPPRESS_MS = 2000` recently-on suppression (line 174)
5. `lowerHasRoadHere` precheck (lines 185–187)
6. `L > localPlayerLayer && !recentlyOn && lowerHasRoadHere` outer gate (line 197)
7. distance-based fade gradient (lines 198–211)
8. `lookAheadLayer` approach gate (lines 212–222)
9. `isUnderRealBridgeCrossing` final geometric guard (line 209)
10. Lerp via `layerAlphaState` (lines 225–232)

Runtime layer-snap in `src/Game.ts:simStep`:

- Line 458: `track.geoLayerSnapTarget(...)` — flips `car.layer` based on
  geometric containment every tick. Suspected cause of "wrong layer at
  crossing → wall hit" in `wallhit-1779487969179.json`.

Track helpers in `src/components/Playfield/Track.ts`:

- `geoLayerAt` (line 268) — find highest layer containing point
- `isUnderRealBridgeCrossing` (line 335) — KEEP, used by new single rule
- `lookAheadLayer` (line 370) — REMOVE if no callers
- `geoLayerSnapTarget` (line 425) — REMOVE

## Recorded traces (regression suite)

All in `/Users/max/code/SwayTrace/logs/`:

| File | Frames | Bundle | What happened |
|---|---|---|---|
| `leave-1779484146844.json` | 361 samples | none | Car drifted off-track somewhere |
| `wallhit-1779487969179.json` | 1258 samples + 2 events | `custom_rgl3retss` | Layer changed 0→1 at (4760.8, 3132.9) then wall hit at (4873, 4197.8) with car on layer 1 |
| `flicker-1779530023527.json` | 2293 frames | `custom_rgl3retss` (full bundle) | Bridge alpha flickers between fade and opaque while stationary under bridge |

Sample schema (leave/wallhit): `{ t, x, y, vx, vy, a, L, geoL, z, keys, hit }`
Frame schema (flicker): `{ t, pos:{x,y}, vel:{x,y}, speed, layer, distances, lookAhead, alphasAfter }`

The flicker trace includes `alphasAfter` per layer per frame — that's
exactly what the new probe needs to assert: layer-1 alpha should stay at
MIN_ALPHA across the whole stationary window in the trace.

## Why removing geoLayerSnapTarget is safe

The runtime has two layer-change mechanisms:
- **Auto-snap** (`geoLayerSnapTarget`) — geometric, every tick, removed
- **Transition polygons** (P012, `LayerTransitions.apply`) — explicit
  authored zones, owned by editor

After removal, the only way `car.layer` changes is by driving through a
transition polygon. If a player drives off the road and somehow leaves
their layer's geometry, that's a chunker/track-authoring problem the
new behavior makes visible instead of papering over.
