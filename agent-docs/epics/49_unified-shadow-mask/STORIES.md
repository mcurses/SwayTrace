# E49 — Unified Shadow Mask (monotonic-darken contract)

**Goal:** end the recurring "negative / XOR shadow" bug class. A shadow must only ever
*darken*; two overlapping shadows must be no lighter than either one alone; nothing a
shadow does may ever lighten a pixel. Enforce that invariant structurally with a single
`ShadowMask` accumulation buffer used by both daytime cast passes, so the bug becomes
impossible regardless of any caster polygon's winding.

## Reported symptom (2026-06-22)

Under a bridge (sunlight already occluded → dark band on the road below), a prop/mountain
sitting ON the bridge casts a shadow whose silhouette appears as a *lighter* cut inside the
dark band — a "negative shadow". Screenshot: jagged grey shapes lightening the under-bridge
darkness, plus a faint rainbow/XOR seam artifact.

## Root cause (diagnosed via pipeline trace, 2026-06-22)

`ShadowRenderer.drawShadowsForReceiver` builds a per-layer shadow **mask**: every caster
above the layer (bridge chunks, mountain/prop metaball blobs, cars) has its silhouette
added to a shared `Path2D`, the path is filled black, clipped to the road, then composited
**once** with `multiply` at ~0.45 alpha. A hole in the mask (alpha 0) = no darkening there =
the brighter pixel underneath shows through = reads as a *lighter cut inside the dark band*.

The hole comes from **winding-rule cancellation**. All polygon casters — the bridge chunk
AND every prop/mountain blob — are accumulated into one shared `polygonsPath` and filled
with the default nonzero winding rule (`ShadowRenderer.ts:341`). The code comment at
`:330-338` claims each Path2D has "internally consistent winding", but that is **false for
`polygonsPath`**: it mixes chunker-generated bridge rings with d3-contour metaball blobs
(which carry holes / right-hand-rule winding). Where a prop-blob silhouette overlaps the
bridge-chunk silhouette with *opposite* winding, the winding numbers cancel in the overlap →
unfilled → hole → "negative shadow".

This is the same root cause behind a long ping-pong of band-aids that kept partitioning
casters across Path2Ds: P027 ("combine into one Path2D" → hole punch), P031 ("split into
three fills"), P040 (re-add anchor ellipse after a refactor dropped it), P098 (overlapping
lamp car-shadows cancelling → proportional-alpha workaround, admitted "technically still
incorrect"), E48.1/E48.3 (on-ramp car cast by two passes → detached blob → suppress one).
Geometry was unified in E40; shadow **compositing** never was. The monotonic-darken
invariant is currently enforced by hand-partitioning casters — fragile, and every new caster
combination finds an unanticipated partition.

## Approach

Introduce a `ShadowMask` accumulator whose contract guarantees monotonic darkening:

- **Each caster silhouette is rasterized independently as opaque black with `source-over`.**
  source-over(black over black) is idempotent and source-over(black over transparent) is
  just black, so overlaps can NEVER cancel and NEVER exceed full black — *regardless of any
  polygon's winding*. Winding only ever matters WITHIN a single caster (a d3-contour blob's
  own outer+hole donut), which is the legitimate, internally-consistent use of nonzero fill.
- The accumulated mask is clipped to the road (unchanged: `destination-in`) and composited
  **once** with `multiply` at shadow strength (unchanged).
- Both `drawShadowsForReceiver` and `drawShadowsForOneRamp` route their caster fills through
  the same accumulator, so the invariant holds for flat and ramp receivers alike.

The current 3-Path2D split (ellipses / polygons / dynamic) was a partial, accidental form of
this. The fix generalizes it: per-caster fills, never a shared cross-caster path.

## Verification strategy

`node-canvas` is unavailable, so the monotonic-darken pixel invariant is a **Playwright probe
(probe 30)**, with pure unit tests for any extracted logic:

- **Probe 30 — monotonic darken.** Render shadow A alone, shadow B alone, and A+B together
  in the same scene; assert at every sampled pixel `alpha(A∪B) >= max(alpha(A), alpha(B))`
  (union never lighter than either). Plus the live repro: a prop blob on a bridge over a
  flat road under sun — assert no pixel inside the under-bridge shadow band is brighter than
  the band's surrounding shadow (no hole). With the OLD shared-path fill this probe FAILS
  (overlap region is lighter) → not-vacuous.
- **Unit tests** for any pure helper (caster enumeration order, winding normalization if
  added) so a regression to a shared-path fill is caught in `jest` too.

## Findings Reference

- `src/render/ShadowRenderer.ts` — `drawShadowsForReceiver` mask build (~160-371, the
  3-Path2D fill at ~330-342 is the bug site), `drawShadowsForOneRamp` (~567-905).
- `src/render/CompositeRenderer.ts` — per-layer composite loop, shadow pass call sites.
- `agent-docs/findings/shadow-physics.md` — physical shadow model (update on completion).
- Prior band-aids: PATCHES P027, P031, P040, P098; epics E40, E47, E48.

## Non-Goals

- The **night lamp-shadow** path (`destination-out` carve of the lit canvas, P098/P100) — a
  fundamentally different compositing model (subtracting light, not adding darkness). Its
  overlap-cancellation has its own proportional-alpha workaround. Unifying it onto the same
  buffer is a worthwhile follow-up but is OUT of scope here to keep the change focused and
  low-risk. Flag it in NOTES as a candidate E50.
- Geometry / seam work (done in E40/E41).
- Changing shadow strength, color, softness, or the day-cycle light direction — visuals for
  *correctly-rendered* shadows must stay pixel-stable for non-overlap regions.

## Stories

### S49.1 — `ShadowMask` accumulator + monotonic-darken proof

**ACs:**
- [ ] A `ShadowMask` accumulator (own module) that takes per-caster silhouette fills via
  `source-over` opaque black, clips to a road mask via `destination-in`, and exposes the
  result for a single `multiply` composite. The contract "overlaps darken, never cancel,
  never exceed full black" is documented at the type.
- [ ] Pure unit tests for any extracted logic (e.g. caster enumeration / winding
  normalization helper) green in `jest`.
- [ ] Probe 30 scaffolded: renders A alone / B alone / A+B and asserts
  `alpha(A∪B) >= max(alpha(A), alpha(B))` at sampled pixels. Demonstrated to FAIL against
  the pre-fix shared-path fill (capture the failing output once as not-vacuous evidence),
  then PASS against `ShadowMask`.
- [ ] `build` / `typecheck` / `lint` / tests green; existing shadow probes (11, 24, 27, 28)
  unchanged for non-overlap regions.

### S49.2 — Migrate the receiver pass onto `ShadowMask` (fixes the reported bug)

**ACs:**
- [ ] `drawShadowsForReceiver` routes bridge-chunk and prop/mountain-blob silhouettes through
  `ShadowMask` as independent per-caster `source-over` fills — no shared cross-caster path.
  Within-caster holes (d3-contour donuts) still render via the caster's own nonzero fill.
- [ ] Probe 30's live repro (prop on bridge over flat road, under sun) passes: no pixel
  inside the under-bridge shadow band is brighter than the surrounding shadow — the reported
  "negative shadow" is gone.
- [ ] Non-overlap shadow regions are pixel-stable vs. baseline (probes 11/24/28 unchanged).
- [ ] `build`/`typecheck`/`lint`/tests green.

### S49.3 — Migrate the ramp pass + verify coherence + docs + self-rate

**ACs:**
- [ ] `drawShadowsForOneRamp` routes its static and dynamic caster fills through the same
  `ShadowMask` contract (per-caster source-over), so ramp-receiver overlaps obey monotonic
  darkening too.
- [ ] Full visual-probe suite shows no NEW regressions vs. the recorded baseline; probe 30
  green for both flat and ramp receivers.
- [ ] `agent-docs/findings/shadow-physics.md` updated: document the monotonic-darken contract
  and that all daytime caster accumulation goes through `ShadowMask`. Note the night
  lamp-shadow path as the remaining non-unified site (candidate E50).
- [ ] Self-rate run appended; any dimension ≤ 2 blocks the next epic.
