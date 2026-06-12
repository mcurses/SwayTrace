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
- [ ] Pure helper `splitLayers(layers, splitLayer)` in a testable module: returns
  `{ below, above }` partition (`below` = `L <= splitLayer`, `above` = `L > splitLayer`).
  Unit tests: car below all, car above all, car mid-stack, empty layers, negative layers.
- [ ] `WorldRenderer.drawCars(...)` extracted verbatim from the `drawFrame` car loop (pure
  code move; behavior identical). The decoration-shadow + `drawBelow` + particle + car block
  becomes an `overlay(ctx)` closure passed to `compositeTrack`.
- [ ] `compositeTrack` accepts an optional `overlayAtCarLayer?: (ctx) => void`. Canvas2D
  path: paints layers ≤ split, runs the overlay, paints layers > split. GL path: flushes
  (`end`+blit), runs overlay, `begin`s a fresh segment for the above layers. Car-on-top
  case (no layer > split): overlay fires after the full composite.
- [ ] GL diagnostics stay correct: `glMs` excludes the overlay (car-draw) time;
  `glFrames`/`glTextureUploads` account both segments; texture uploads do NOT increase vs
  single-pass for the same scene (assert via probe counter).
- [ ] With the overlay wired but the car on the top layer, output is byte-identical to
  pre-epic (replay-trace / glcomposite probes at baseline).
- [ ] `build`, `typecheck`, `lint`, full suite green (no baseline regressions).

### S46.2 — Occlusion correctness + fade preserved

**ACs:**
- [ ] New visual probe `scripts/probes/26-car-occlusion.mjs`: places a tall feature
  (bridge chunk + a sliced model spanning layers above 0), parks the local car on layer 0
  under it, and asserts the composite pixel at the car's screen position is the
  bridge/model surface color (occluding the car), NOT the car sprite — while a control
  frame with the car on the TOP layer shows the car. Mountain case included.
- [ ] Fade preserved: under a bridge-flagged chunk the occluding layer is semi-transparent
  (alpha < 1 via the EMA), verified by sampling that the car tints through rather than
  being fully hidden; a solid (non-bridge) model layer fully occludes.
- [ ] Ground decorations (`aboveLayer <= carLayer`) and particles are likewise occluded by
  the above-car layers (they moved into the overlay) — spot-checked in the probe.
- [ ] Mountain baseline (probe 09) + glcomposite parity (probe 24) + replay-trace (probe 08)
  unchanged vs the recorded E45 baseline.

### S46.3 — Docs, perf capture, self-rate

**ACs:**
- [ ] `agent-docs/findings/car-layer-occlusion.md`: the split mechanism, the
  local-player-centric limitation, the fade interaction, and the measured per-frame GL
  overhead (compositeBreakdown `glMs` single-pass vs split on the dev machine).
- [ ] EPICS.md / PROGRESS.md updated; NOTES.md finalized with deviations.
- [ ] `/self-rate` green (no dimension ≤ 2).
