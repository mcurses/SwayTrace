# E49 — Notes

## Why this epic exists

The "negative / XOR shadow under bridges" symptom has been fixed individually many times
(P027, P031, P040, P098, E48.x). A broad pipeline + history analysis (2026-06-22) found a
single recurring root cause: daytime shadow **masks** accumulate multiple casters into a
shared `Path2D` and fill with a winding rule, so overlapping silhouettes of inconsistent
winding cancel → holes → "negative shadow". E40 unified the seam *geometry*; the shadow
*compositing* was never unified. This epic adds the missing abstraction.

## The invariant (load-bearing)

> A shadow can only ever darken. Two overlapping shadows = no lighter than either alone.
> Nothing a shadow does can ever lighten a pixel.

Mechanism that guarantees it: each caster silhouette rasterized independently as opaque black
via `source-over`. Idempotent on overlap, clamped at full black, winding-agnostic across
casters. Winding still matters *within* one caster (a d3-contour blob's outer+hole donut) —
that is the legitimate use and stays.

## Confirmed mechanism (code read, 2026-06-25)

`ShadowRenderer.drawShadowsForReceiver` builds the mask with THREE Path2Ds:
- `ellipsesPath` — per-feature anchor disks (`:198-199`), filled separately ✅
- `dynamicPath` — car sweep rectangles (`:318-324`), filled separately ✅
- `polygonsPath` — **mixes** metaball/model blob silhouettes (`:227`,
  `addPath(getOrBuildBlobPath(blob), translate)`) AND chunker bridge rings (`:258-262`,
  `moveTo`/`lineTo`/`closePath`), then a SINGLE nonzero fill at `:341`.

The three are filled source-over (`:339-342`), so cross-*group* overlaps are fine. The bug is
WITHIN `polygonsPath`: it nonzero-fills a heterogeneous set of rings whose windings are not
guaranteed consistent. d3-contour blobs follow the right-hand rule (outer CCW, holes CW); the
chunker rings (`getExtraBoundariesForRender`) have their own winding. Any overlap where the
signed winding numbers sum to 0 → unfilled → hole → "negative shadow". Two failure modes:
(a) a bridge-chunk ring of opposite winding overlapping a prop-blob outer ring (the reported
prop-on-bridge case); (b) one blob's CW hole landing on another blob's CCW body.

**Fix granularity:** one source-over fill PER caster, where a caster = one silhouette with its
own internally-consistent winding (outer + its own holes). Blobs: one fill per blob. Chunks:
one fill per chunk (its `extras[i]` ring set together, to preserve the road-band donut).
Cross-caster unioning then happens via source-over (idempotent black) — winding-agnostic.
The ramp pass (`drawShadowsForOneRamp`) needs the same treatment (verify its accumulation in
S49.3).

## Decision log

- **Receiver + ramp daytime passes only.** The night lamp-shadow path uses `destination-out`
  to carve light (a different model with its own P098 workaround). Out of scope; flagged as
  candidate E50 so the unification can finish later without bloating this change.
- **Probe over node-canvas.** node-canvas isn't installed; the monotonic-darken pixel
  invariant runs as Playwright probe 30 (browser canvas), matching existing visual probes.
  Pure logic still gets jest unit tests.
- **Not-vacuous evidence.** Probe 30 must be shown to FAIL against the current shared-path
  fill before the fix, so green-after proves the fix rather than a tautology.

## Estimate (calibration)

Captured epoch start 1782381156 (2026-06-25). Gut: multi-story render refactor + new probe →
"a day or two". Per ~/.claude/rules/estimate-calibration.md this almost certainly collapses
to focused hours; logging actual at close.
