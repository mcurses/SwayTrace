# Car layer occlusion + environment fade (E46)

## What changed

Before E46 the local car drew **once, after the entire `compositeTrack`**, so nothing in the
track composite (bridges, mountains, sliced models) ever occluded it — only decorations
(`DecorationRenderer.drawAbove`, gated on `aboveLayer > carLayer`) did. The "bridge
occlusion" players saw was actually just the bridge-alpha fade thinning the bridge; the car
was always painted on top.

E46 makes higher-layer track/bridge/model surfaces occlude the car when the car is on a
lower layer, AND fade the same way bridges do so the car shows through.

## Mechanism

### 1. Split the composite at the car's layer (S46.1)

`compositeTrack` takes an optional `overlayAtCarLayer(ctx)` callback. The per-layer loop
fires it at the first layer `L > localPlayerLayer`:

```
… paint layers ≤ localPlayerLayer …
endGLSegmentToCtx()        // flush the below-car GL segment to ctx
overlayAtCarLayer(ctx)     // decoration shadows + drawBelow + particles + cars onto ctx
glChain.begin(...)         // fresh GL segment
… paint layers > localPlayerLayer …  // these occlude the car
endGLSegmentToCtx()
```

The overlay closure (built in `WorldRenderer.drawFrame`) holds the decoration-shadow,
`drawBelow`, particle, and car draws — extracted into `WorldRenderer.drawCars`. When the car
is on the top layer (no layer `> localPlayerLayer`), the overlay fires after the full
composite — byte-identical to the pre-E46 order. Split point = `localPlayerLayer` (the
integer the caller passes, same value decorations split on).

### 2. Environment fade (S46.2)

The bridge fade gate keyed on `signedDistanceToBridgeAt` (bridge-flagged road chunks only).
Generalized to `dOcclude = min(dBridge, dBlob)`, where `dBlob` is the signed distance from
the car to the nearest cached blob AABB at `L > carLayer` (negative = car is under the
footprint). The same EMA + smoothstep + ramp-suppress drives the alpha, so a model/mountain
layer the car drives under fades toward `MIN_ALPHA` (0.35) and the car shows through.

## Performance

Not heavy. Total layer draw work is unchanged — each layer paints exactly once, in exactly
one of the two segments; P127 viewport culling applies in both.

- **Canvas2D path**: the loop runs in two segments with the overlay between — free.
- **GL path (E44)**: one extra `gl.clear` + one extra `end()` + one extra screen-sized
  `drawImage` per frame. `GLCompositor.begin()` keeps the texture cache, so **zero extra
  texture uploads** (probe 24: `uploads/frame` stays 7, `meanΔ` 0.001 — unchanged).
- **Fade**: `dBlob` is a handful of cached-AABB comparisons per above-car layer the car is
  under; negligible CPU, zero GPU.

## Known limitations (v1, by design)

- **Local-player-centric.** Occlusion + fade key on the LOCAL player's layer (single split,
  same as decorations). A remote car on a high layer while the local car is low gets
  approximate occlusion. True per-car occlusion would need per-car z-sorting — out of scope.
- **Ramp-suppress shares the layer.** The fade's ramp-suppress ("don't fade while driving up
  a ramp to this layer") is keyed on layer, not feature kind. If a model occupies a layer
  that a real bridge ramp also targets, the fade is suppressed there. Rare (a model placed
  exactly over a bridge ramp's target layer); place model layers clear of ramp layers to
  avoid. The probe puts its model at `baseLayer 5` for this reason on autofig8.
- **Off-road models don't fade.** The fade requires `playerInOwnLayer` (car on a road chunk
  under the model). A model over an area the car can't drive stays solid (occludes hard).
  Intended.

## Verification

- Unit: `splitLayers.test.ts` (10) — the layer partition.
- Visual: `scripts/probes/26-car-occlusion.mjs` — autofig8 + a model spanning upper layers:
  car under → those layers fade to ~0.38 (car shows through); car on top → solid; composite
  pixel flips model→car. Pins `car.prevPos` to defeat render-time interpolation under pause.
- Parity: probe 24 (GL vs 2D) unchanged; probes 08/09 match the recorded flaky baseline.
