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
- [x] A `ShadowMask` accumulator (own module) that takes per-caster silhouette fills via
  `source-over` opaque black, clips to a road mask via `destination-in`, and exposes the
  result for a single `multiply` composite. The contract "overlaps darken, never cancel,
  never exceed full black" is documented at the type. → `src/render/ShadowMask.ts`.
- [x] Pure unit tests green in `jest` → `ShadowMask.test.ts` (5): each caster = one
  source-over black fill; N casters → N fills (guards re-batching); clipTo = destination-in.
- [x] Probe 30 asserts `alpha(A∪B) >= max(alpha(A), alpha(B))` on a real canvas. The legacy
  shared-path nonzero fill is run as a CONTROL in the same probe and shown to hole at an
  opposite-winding overlap (α=0) — not-vacuous evidence — while per-caster source-over stays
  fully dark (α=255).
- [x] `build` / `typecheck` / `lint` / tests green (550 pass / 3 Score baseline); pipeline
  untouched so probes 11/24/27/28 unchanged.

### S49.2 — Migrate the receiver pass onto `ShadowMask` (fixes the reported bug)

**ACs:**
- [x] `drawShadowsForReceiver` routes bridge-chunk and prop/mountain-blob silhouettes through
  `ShadowMask` as independent per-caster `source-over` fills — no shared cross-caster path
  (`polygonsPath` → per-blob + per-chunk `casterPaths`). Within-caster holes still render via
  the caster's own nonzero fill.
- [~] Live prop-on-bridge repro: ATTEMPTED via a generated fixture + runtime caster toggle,
  but full-composite screen sampling is confounded by the prop's own body, lamps, and
  road-clipping (`maxDarken=0` — the shadow didn't land on the sampled road points, and a
  +174-lum "lighten" was the prop body, not a hole). A flaky scene probe is worse than none,
  so this is deferred to a user gameplay check. The mechanism is instead locked
  deterministically by probe 30 (real-canvas hole reproduction + monotonic per-caster proof)
  and the ShadowMask unit test; see NOTES.
- [x] Non-overlap shadow regions pixel-stable: probes 11/24/27/28/29 pass individually; 13 R2
  is the pre-existing E45.5 off-canvas-sample flake (lum 158/160 on-canvas, 0 when flaky),
  not affected by this change (A/B confirmed).
- [x] `build`/`typecheck`/`lint`(0 errors)/tests (550 pass / 3 Score baseline) green.

### S49.3 — Migrate the ramp pass + verify coherence + docs + self-rate

**ACs:**
- [x] `drawShadowsForOneRamp` routes its static and dynamic caster fills through the same
  `ShadowMask` contract (per-caster source-over into the mask, then ONE multiply composite of
  the warp-clipped mask — avoids both hole-cancellation and overlap double-darkening). Chunks
  group per-chunk; the car stamp sweep is one caster. `tracePolygon` writes to any `CanvasPath`.
- [x] No new regressions: ramp-leak (14), glcomposite-parity incl. ramp-eval-midnight (24),
  ramp-shadow-repro (28), lighting-eval (11) green individually; probe 30 green. 13 R2 is the
  pre-existing off-canvas-sample flake (lit lum 157-165 vs 145 threshold). Full jest 550 pass.
- [x] `shadow-physics.md` updated — new §10 documents the monotonic-darken contract, both
  passes using `ShadowMask`, supersedes the old "all silhouettes in ONE path" self-check, and
  flags the night lamp-shadow path as candidate E50.
- [x] Self-rate run appended (5.0 overall; the auditor's Docs-freshness=2 was the
  pre-finalization state, resolved by this epic-close). `agent-docs/SELF_RATINGS.md` + this
  STORIES + PROGRESS + EPICS + NEXT_ACTIONS all finalized.
