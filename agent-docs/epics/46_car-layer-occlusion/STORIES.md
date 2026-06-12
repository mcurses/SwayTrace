# E46 — Car Layer Occlusion

**Goal:** the local car (and ground-level decorations/particles) should be **occluded
by higher-layer track surfaces** — bridges AND sliced 3D models — when the car is on a
lower layer, instead of always drawing on top. The existing bridge-alpha *fade* is
preserved, so a higher layer occludes the car but stays semi-transparent where it fades —
you see your car through the faded bridge/model. This is the same `drawBelow`/`drawAbove`
split decorations already use (`aboveLayer > carLayer` → draw after the car), applied to
the per-layer track composite.

## Root cause (confirmed 2026-06-13)

`WorldRenderer.drawFrame` runs the ENTIRE `compositeTrack` (all layers, low→high) BEFORE
the car loop (line ~995). The only thing that paints over the car by layer today is
`DecorationRenderer.drawAbove` (`aboveLayer > localPlayerLayer`). Bridges and model/mountain
blobs live inside `compositeTrack`, so they never occlude the car. What reads as "bridge
occlusion" is just the bridge-alpha EMA fade thinning the bridge — the car was always on top.

## Approach — split the composite at the car's layer

Inject the car + ground overlay (decoration shadows, `drawBelow`, particles, cars) into the
per-layer loop at the boundary `L > localPlayerLayer`:

1. `compositeTrack` paints layers ≤ `localPlayerLayer`.
2. At the first layer `> localPlayerLayer`: flush the GL chain to `ctx`
   (`end()` → `drawImage`), run the injected overlay (ground decals + cars draw onto `ctx`),
   then `begin()` a fresh GL segment.
3. `compositeTrack` paints layers `> localPlayerLayer` over the car (with their existing
   fade alpha → the transparency the user wants).
4. `DecorationRenderer.drawAbove` (canopies) stays last.

When the car is on the top layer (no layer `> localPlayerLayer`), the overlay fires after
the full composite — byte-identical to today.

## Why this is not perf-heavy

- **Total draw work unchanged**: every layer paints exactly once; each is in exactly one of
  the two segments. P127 viewport culling still skips off-screen layers in both.
- **Canvas2D path**: the loop just runs in two segments with the overlay between — free.
- **GL path (E44)**: one extra `gl.clear` + one extra `end()` + one extra screen-sized
  `drawImage` per frame. `GLCompositor.begin()` keeps the texture cache, so **zero extra
  texture uploads** — re-begin reuses the cached layer textures. Small fixed cost,
  independent of layer/model count.

## Findings Reference

- `src/render/CompositeRenderer.ts` — `compositeTrack`: GL `begin` (~213-221), per-layer
  loop (~232-774), GL `end`+blit (~776-792). The split injects between layers.
- `src/render/WorldRenderer.ts` — `drawFrame`: `compositeTrack` call (~909), decoration
  shadows/`drawBelow` (~915-926), particles (~932-959), car loop (~962-1016),
  `drawAbove` (~1022). The middle block moves into the injected overlay.
- `src/render/gl/GLCompositeChain.ts` — `begin()` clears + keeps scratch; `end()` flushes
  scratch + returns the composited canvas. Safe to flush/re-begin mid-frame.
- `src/render/gl/GLCompositor.ts` — `begin()` does `gl.clear` but does NOT clear the
  texture cache (keyed by canvas identity, evicted only >64 / on context loss).
- `src/render/DecorationRenderer.ts` — the `drawBelow`/`drawAbove` template
  (`aboveLayer > playerLayer`).
- `scripts/probes/24-glcomposite-parity.mjs` — GL vs 2D parity harness (reuse for the
  split parity check). `scripts/probes/08-replay-trace.mjs` — under-bridge sampling.

## Non-Goals (this epic)

- Per-remote-car occlusion. The split is the LOCAL player's layer (same as decorations); a
  remote on a high layer while the local car is low gets approximate occlusion. Documented,
  not fixed (would need per-car z-sorting — a different model).
- Changing the bridge-fade curve / alpha behavior. We REUSE it untouched.
- Physics / collision. Visual z-order only.
- Reworking decoration layering semantics.

## Stories

### S46.1 — Split-at-car-layer composite seam

**ACs:**
- [x] Pure helper `splitLayers(layers, splitLayer)` in a testable module: returns
  `{ below, above }` partition (`below` = `L <= splitLayer`, `above` = `L > splitLayer`).
  Unit tests: car below all, car above all, car mid-stack, empty layers, negative layers.
- [x] `WorldRenderer.drawCars(...)` extracted verbatim from the `drawFrame` car loop (pure
  code move; behavior identical). The decoration-shadow + `drawBelow` + particle + car block
  becomes an `overlay(ctx)` closure passed to `compositeTrack`.
- [x] `compositeTrack` accepts an optional `overlayAtCarLayer?: (ctx) => void`. Canvas2D
  path: paints layers ≤ split, runs the overlay, paints layers > split. GL path: flushes
  (`end`+blit), runs overlay, `begin`s a fresh segment for the above layers. Car-on-top
  case (no layer > split): overlay fires after the full composite.
- [x] GL diagnostics stay correct: `glMs` excludes the overlay (car-draw) time;
  `glFrames`/`glTextureUploads` account both segments; texture uploads do NOT increase vs
  single-pass for the same scene (assert via probe counter).
- [x] With the overlay wired but the car on the top layer, output is byte-identical to
  pre-epic (replay-trace / glcomposite probes at baseline).
- [x] `build`, `typecheck`, `lint`, full suite green (no baseline regressions).

### S46.2 — Environment fade (models/mountains fade like bridges)

After S46.1 a model occludes the car SOLID — under it the car vanishes. The user wants the
"bridge transparency" for environment too: a model/mountain layer above the car should fade
semi-transparent (so the car shows through) exactly like a bridge. The bridge fade keys on
`signedDistanceToBridgeAt` (bridge-flagged road chunks only); extend it to blob footprints.

**ACs:**
- [x] Fade gate generalized from `dBridge` to `dOcclude = min(dBridge, dBlob)`, where
  `dBlob` is the signed distance from the car to the nearest cached blob AABB at layer
  `L > carLayer` (negative = under). Model/mountain layers the car is under fade toward
  `MIN_ALPHA` via the same EMA + smoothstep as bridges; the bridge path is unchanged
  (a track with no blobs computes `dBlob = Infinity` → byte-identical).
- [x] New visual probe `scripts/probes/26-car-occlusion.mjs`: parks the local car on
  layer 0 under a sliced model spanning upper layers and asserts (a) the car is occluded
  (composite at the car shows model color, not the car) AND (b) the occluding layer fades
  (sampled alpha < 1, so the car tints through) — vs a control with the car on the top
  layer showing the car solid.
- [x] Ground decorations (`aboveLayer <= carLayer`) and particles are occluded by the
  above-car layers (moved into the overlay) — spot-checked.
- [x] glcomposite parity (probe 24) unchanged; mountain (09) / replay-trace (08) match the
  recorded flaky baseline (no NEW failures).

### S46.3 — Docs, perf capture, self-rate

**ACs:**
- [x] `agent-docs/findings/car-layer-occlusion.md`: the split mechanism, the
  local-player-centric limitation, the fade interaction, and the measured per-frame GL
  overhead (compositeBreakdown `glMs` single-pass vs split on the dev machine).
- [x] EPICS.md / PROGRESS.md updated; NOTES.md finalized with deviations.
- [x] `/self-rate` green (no dimension ≤ 2).
