# E46 — Notes

## Origin

User: "the car is drawn above the placed 3d objects regardless of layers… it should be
rendered underneath the bridge. what i meant is the bridge transparency tho." Confirmed via
code read + the Explore subagent: the car always draws after the full `compositeTrack`, so
nothing in the track composite (bridges, mountains, models) ever occludes it — only
`DecorationRenderer.drawAbove` does. The bridge "occlusion" the user saw was the bridge-alpha
fade. Fix = split the composite at the car's layer and draw the car in the middle, mirroring
decorations' `drawBelow`/`drawAbove`.

## Design decisions

- **Split point = `localPlayerLayer`** (the integer the caller passes, same value
  decorations already split on). Keeps consistency with decoration occlusion and avoids
  ramp-transition flicker from the fractional `renderLayer`.
- **Injection over double-call.** Rather than calling `compositeTrack` twice (which would
  double the once-per-frame resets / EMA / diagnostics setup), inject an `overlayAtCarLayer`
  callback fired at the `L > split` boundary inside the single existing loop. One invocation
  → all per-frame state stays exactly as today; only the GL chain is flushed + re-begun at
  the boundary. Lower risk to the intricate bridge-alpha EMA and jitter diagnostics.
- **GL re-begin is safe + free of extra uploads**: `GLCompositor.begin()` clears the
  framebuffer but keeps the texture cache (keyed by canvas identity, evicted only >64 / on
  context loss). `GLCompositeChain.end()` flushes pending scratch. So flush→overlay→begin
  mid-frame reuses cached layer textures.
- **glMs correction**: the overlay (car/particle draw) is not GL work; measure its duration
  and subtract from the `glMs` accumulator so the v2-gating metric stays clean.

## Known limitation (documented, not fixed)

Occlusion keys on the LOCAL player's layer (single split). A remote car on a high layer
while the local car is low gets approximate occlusion (drawn in the same overlay, under the
above-local-layers). This matches existing decoration behavior; true per-car occlusion needs
per-car z-sorting — out of scope.

## Open questions (resolve during impl)

- Decoration SHADOWS (`drawShadows`, all decorations) — keep them in the overlay (ground
  level, occluded by above-car layers) or before the whole composite? Leaning: in the
  overlay with `drawBelow`, since a canopy's ground shadow belongs at ground level and
  should be occluded by a bridge above. Verify no double-shadow.
- Particle perf-stat (`lastParticleStats`) logic moves into the overlay closure verbatim.

## Implementation log (2026-06-13)

- S46.1 ✅ split mechanism (overlay injection + drawCars extraction + splitLayers helper,
  10 tests). Live-verified via screenshots: car layer-0 under an 8-layer model occluded;
  car layer-9 on top. Probe 24 parity identical (uploads/frame 7).
- S46.2 ✅ environment fade (dOcclude = min(dBridge, dBlob)). Probe 26 PASS: under → 0.38,
  solid above, pixel flip.
- **Probe-debugging trail** (all probe artifacts, not feature bugs): (1) car off-road →
  playerInOwnLayer false; (2) model at baseLayer 1 collided with autofig8's layer-1 bridge
  ramps → ramp-suppress cancelled the fade; (3) render() interpolates car.position between
  prevPos and the set pose under pause → fade sampled the wrong position. Fixes: model on a
  real road node, baseLayer 5 (clear of ramps), pin car.prevPos. Internal `__e46dbg`
  instrumentation (removed before commit) pinned each cause.
- Three known limitations documented in findings/car-layer-occlusion.md: local-player-centric
  occlusion, ramp-suppress layer sharing, off-road models don't fade.

## Deviations

- S46 originally scoped 3 stories with S46.2 as "occlusion correctness". Reframed S46.2 to
  "environment fade" once the user clarified they want the bridge transparency for models
  (occlusion alone leaves the car hidden under a solid model). The occlusion-correctness
  checks folded into probe 26.
