# E18 — Ramps as first-class racing surface

User ask (2026-05-24, translated): "Ramps need to become first-class
citizens — they're part of the basic racing experience. Right now
there's just a sudden drop in height and nothing else. What I want is
that when you drive up a ramp, you slowly get bigger and so on. The
rendering doesn't have to be fancy — in my head it was something like
a rectangle being warped on screen, or like CSS's 2D Perspective.
Probably you won't do this with CSS, but just a rectangle where you
can move the four corner points individually. That probably lets you
fake a lot of perspective without much compute."

## What "first class" means here

- **Car scales smoothly** while climbing a ramp (instead of the
  current step jump that happens at the layer transition).
- **The ramp surface itself** reads as a sloped quad — not a flat
  road segment at a different parallax. Cheap fake-3D via
  four-corner-pinned quad warp, not real 3D.
- **Hooks into the existing seam / layer-transition system**, doesn't
  invent a parallel mechanism.

## Draft stories (refine in `/epic-start`)

- 18.1 — Smooth car scale across ramp traversal: instead of switching
  the per-layer perspective `factor` in one frame at the layer-change
  seam, interpolate the car's render scale across the ramp's
  arc-length window (see 18.2).
- 18.2 — **Editable ramp length** (user-requested 2026-05-24): every
  ramp seam grows a `rampLengthFraction: number` field on its
  `SeamOverride`, representing the fraction of the segment-arc that
  the ramp visually occupies on each side of the seam (default 0.5).
  Editable inline in the React Node Panel when the selected node has
  a ramp seam — slider `[0, 1]`. The interpolation in 18.1 reads this
  value to know "how long is the ramp", so a long ramp = gradual
  scale climb, short ramp = punchy scale jump.
- 18.3 — Ramp surface as a 4-corner quad warp: render the ramp chunk
  with `ctx.transform` driven by four user-pickable corner points so
  the apparent perspective tilts up. Editor: drag the four corners in
  the V tool when a ramp seam is selected.
- 18.4 — Persistence: `rampLengthFraction` + corner offsets live on
  the seam override (`SeamOverride.cornerWarp`, …) so they save/load
  with the bundle.
- 18.5 — Defaults: a freshly-created ramp gets sensible default
  values so it looks like a ramp without any editor fiddling.

## Out of scope

- Real 3D height-mapped geometry (we're 2.5D, not 3D).
- Physics changes — cars stay on the 2D plane, only the *visual*
  scale/perspective changes.
- Per-frame dynamic camera tilt — the warp is static per ramp.

## Findings reference

- `src/editor/EditorState.ts` — `SeamOverride` is where the warp data
  hangs off.
- `src/render/WorldRenderer.ts` — per-layer `factor` interpolation
  happens here today; 18.1 hooks into the same path.
- `src/components/Playfield/Track.ts` — `drawLayer` is where the
  ramp surface is painted; 18.2 adds the quad-warp transform here.
