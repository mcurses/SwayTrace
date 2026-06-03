# E40 — Notes

## Origin

Filed 2026-06-03 after a 3-agent strategy comparison:

- **Agent A** (clean slate, no codebase knowledge): independently
  proposed "per-layer edge strips + a transition surface quad whose
  vertices are SHARED with both layer ribbons".
- **Agent B** (told about the unsolved problems): defended the
  current architecture + E39 fix. Noise.
- **Agent C** (read the current code, decided evolve vs replace):
  "Evolve — replace overlap + carve + dual-bake with a unified
  ramp-centric model where the transition region is a single
  defined shape used consistently by all consumers". Provided the
  6-step migration this epic is built from.

A and C converged on the user's mental model: cut R/2 off each
chunk, leave a gap of width R, fill with one transition polygon,
share vertices across the boundary. Two of three agents independently
reaching the same answer is a stronger signal than either alone.

The user's exact framing (2026-06-03):

> "lets start thinking about it by imagining there's no ramps at
> all. just a layer 0 track, then a layer 1 track part, then back to
> l0. then at the transitions from l0 to l1 we define a ramp length,
> lets say one of some imaginary length unit R=ramplength. we cut
> off R/2 from the l0 part and also R/2 form the l1 part, leaving a
> gap of length R between the l0 part and the l1 part. then we take
> the left and right boundaries of the cut off l0 road and connect
> it to the left and right boundaries of the l1 road. this would
> create a smooth transition with no overlap. the continuous
> lighting, the continuous drift trails, all the stuff that we've
> already figured out how to do would still be applicable."

## Prerequisites

**Do not start E40 until the screen-space + click-coord probe ships.**
The user explicitly required this: "Build the screen-space +
click-coord probe before starting E40, so I can see what you see at
each migration step." Without it, we can't visually verify each
migration step matches the user's view (the current top-down
litCanvas dumps are not what the player sees, which was the structural
failure of E38/E39 verification).

The probe is its own task (TaskId #148). Patch-scope if it stays
≤3 commits; promote to a new epic if it grows.

## Why this is bigger than a patch

E40 touches:

- The chunker (geometry generation)
- The bundle/save format (`rampLengthFraction` → `rampLength`)
- The editor inspector (slider semantics unchanged on the surface,
  changed underneath)
- The lighting bake (delete `cloneAndCarveRamps`)
- The composite renderer (use un-carved lit canvases)
- The per-layer drawLayer (delete the ramp carve)

Six discrete consumers, each needs its own commit + verification.
Cleanly fits an epic with story-level gating.

## Key invariant to test (40.5)

For every authored layer-change seam:

```
chunk_low_side.seam_end_vertex.left  ≈ ramp.v0     (within 0.5 unit)
chunk_low_side.seam_end_vertex.right ≈ ramp.v3
chunk_high_side.seam_end_vertex.left ≈ ramp.v1
chunk_high_side.seam_end_vertex.right ≈ ramp.v2
```

Pre-E40: this fails (chunks extend past the seam by the overlap
amount). Post-E40: this is a hard invariant.

Writing the test FIRST (before 40.1's chunker change) means we have
red-state coverage of the existing bug and green-state coverage of
the fix.

## What COULD go wrong (be prepared)

- **Coarse sampling at a seam** — if the centerline has a node
  density coarser than `rampLength/2`, the chunker's "last sample
  before the seam" may not match the seam_point ± rampLength/2 XY
  exactly. Solutions: (a) extrapolate the seam-end point by walking
  by rampLength/2 along the centerline tangent (not just picking the
  nearest sample); (b) enforce a minimum sample density near seams
  in the editor.
- **Bundle migration edge cases** — bundles with no `seamOverrides`
  array, bundles with mixed legacy + new fields, bundles from
  multiplayer sync. Test by loading every fixture in
  `scripts/probes/fixtures/`.
- **Round-cap halo at chunk seam ends** — `drawLayer` strokes the
  chunk boundary with `lineCap = 'round'`. After 40.1, the chunk
  ends at the seam edge, so the round cap extends ~10px past it.
  Switch to `'butt'` at seam-end vertices only, or accept the residual.

## Out of scope for E40

- RED bug (light leak in bridge shadow). Suspected PointLightGL
  occluder filter bug, separate code path. Re-evaluate after E40
  ships.
- Lamp coverage near ramps (E39 NOTES finding).
- 3+ layer stacks (figure-8 stays 2-layer; multi-layer is theoretical).
