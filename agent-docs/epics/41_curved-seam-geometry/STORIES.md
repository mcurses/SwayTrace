# E41 — Curved seam geometry (parallelogram ramps using arc-length walk)

E40 ended chunks at the ramp polygon's adjacent edge with literally
shared vertices — but only on STRAIGHT centerlines. The straight-line
extrapolation `samplePoint + tangent_at_samplePoint * seamDepth` puts
the seam-edge XY OFF the centerline on curves, and `buildSeamPolygon`
uses a single tangent for both ramp ends so the v1/v2 normal doesn't
match the chunk's local normal at the same XY.

Estimated error on wh00p: 5–15 world units of perpendicular offset
between the ramp's v1/v2 and the chunk's actual ribbon corner at the
same XY. The shared-vertex invariant test from E40.5 passed only
because its fixture was straight (κ=0, both errors zero).

This epic moves to an **on-centerline arc-length walk** for seam-edge
XYs and a **parallelogram ramp** (4 vertices, but v0/v3 and v1/v2 can
have DIFFERENT tangent-derived normals — not constrained to a
rectangle). Both ramp and chunk use the SAME formula at the same XY,
so the shared-vertex invariant holds on any curvature.

## Locked design choices

| Decision | Value |
|---|---|
| Ramp polygon shape | Parallelogram (4 vertices, v0/v3 and v1/v2 may use different normals) |
| Seam-edge XY computation | On-centerline arc-length walk from `samples[i]` by `±seamDepth` world units; linear interpolation between bracketing samples |
| Tangent at seam-edge XY | Centered finite difference at the on-curve XY; same formula for ramp builder + chunk ribbon |
| Public API change | New `buildSeamParallelogram(loXY, loTangent, hiXY, hiTangent, halfWidth)` replaces `buildSeamPolygon(point, prev, next, halfWidth, seamDepth)` |
| Ribbon endpoint override | `generateOpenRibbon` accepts optional `startTangent` / `endTangent` overrides — endpoint offset uses these instead of clamped self-tangent |
| Downstream renderers | NO changes. RampRenderer keeps `poly[0..3]`, RampTrailGL keeps 4-corner buffer, LayerTransitionController uses generic point-in-polygon |
| Invariant test fixture | Curved S-shape centerline (two opposite-curvature arcs, layer transition at the inflection) |

## Stories

### 41.1 — `arcWalkFromSample` utility + unit test

ACs:
- [ ] New helper in `LayerChunker.ts` (or new `arcWalk.ts` module):
  > `arcWalkFromSample(samples, fromIdx, deltaArc, sampleSpacing): { x: number; y: number; tangent: { tx: number; ty: number } }`
  > Returns the on-centerline XY at arc-length `deltaArc` from
  > `samples[fromIdx]`, plus the centered-finite-difference tangent
  > at that XY. Wrap-aware for closed loops.
- [ ] Pure-function unit test in
  `src/editor/__tests__/LayerChunker.arcWalk.test.ts`:
  - Walk by `seamDepth` from sample `i` on a known circle of radius R
    → returned XY at expected angular offset within 0.5 unit
  - Tangent direction at returned XY is perpendicular to the radius
    (cross product with the radial direction near zero)
  - Wrap case: walking past the end of the sample array wraps to
    samples[0]
- [ ] Test verifies sample-spacing parameter: `arcWalkFromSample` with
  `deltaArc = sampleSpacing` returns the same XY as `samples[fromIdx+1]`
  within 0.5 unit.

### 41.4 — Curved-fixture invariant test (RED before 41.2/41.3 land)

ACs:
- [ ] New `LayerChunker.curvedSeam.test.ts` (or new describe block in
  the existing chunker test):
  - S-shape centerline: 50 samples on two opposite-curvature arcs,
    layer transition at the inflection so the seam sits at maximum
    curvature.
  - Asserts: no chunk polygon vertex lies strictly inside any ramp
    polygon (corner-coincidence tolerance 0.5 unit).
- [ ] Test FAILS on current `buildSeamPolygon` (= E40 code) with >0
  violations. Confirms the curve case isn't handled.

### 41.2 + 41.3 — `buildSeamParallelogram` + chunker arc-walk integration (paired)

ACs:
- [ ] `buildSeamParallelogram(loXY, loTangent, hiXY, hiTangent, halfWidth)`
  returns 4 vertices in the same v0..v3 order:
  - v0 = loXY + normal(loTangent) × halfWidth
  - v1 = hiXY + normal(hiTangent) × halfWidth
  - v2 = hiXY − normal(hiTangent) × halfWidth
  - v3 = loXY − normal(loTangent) × halfWidth
- [ ] `buildSeamPolygon` deleted. All call sites pass through
  `buildSeamParallelogram` with arc-walked endpoints.
- [ ] `generateOpenRibbon` gains optional
  `startTangent?: { tx; ty }` and `endTangent?: { tx; ty }` params.
  When set, the offset at points[0] / points[length−1] uses the
  override INSTEAD of the clamped self-tangent.
- [ ] `LayerChunker.chunkByLayer` seam metadata holds
  `loXY, loTangent, hiXY, hiTangent` from `arcWalkFromSample`. Each
  run's `generateOpenRibbon` call passes `startTangent = incomingSeam.hiTangent`
  (or `loTangent`, depending on side) and `endTangent` mirroring.
- [ ] E40.5 straight-fixture invariant still passes (κ=0 → parallelogram
  reduces to rectangle).
- [ ] E41.4 curved-fixture invariant goes GREEN.
- [ ] Existing E18.2 fraction-multiplier test still passes (polygon
  long-axis length scales linearly with rampLength).

### 41.5 — Verify no downstream regressions

ACs:
- [ ] `RampRenderer.drawRampSurfaces` still receives 4-vertex
  `polygon` — no source change required. Verified by typecheck +
  manual code read.
- [ ] `RampTrailGL.drawWarpQuad` still receives 4 screen corners + 4
  UVs — no source change required.
- [ ] `LayerTransitionController` uses generic point-in-polygon — no
  change.
- [ ] `Track.fig8.simulator.test`, `Track.geoLayerSnap.test`,
  `Track.extrasAccessors.test` stay green.
- [ ] All lighting probes (11/12/13/14/20/21) stay green.

### 41.6 — Visual verification + close

ACs:
- [ ] Probe 21-screenspace-bug-inspector re-run at the wh00p curved
  seam (find the most curved transition node — likely one of the
  figure-8 cross bridges) AND at the previously-tested (5847, 3559)
  BLUE location.
- [ ] Overlay shows chunk ribbon offset vertices coincident with ramp
  v1/v2 corners with no perpendicular drift.
- [ ] PROGRESS.md + EPICS.md marked complete.
- [ ] PATCHES.md tombstones for P105/P106 still point at E40 + E41
  as the proper structural resolution.

## Implementation order

1. **41.1** — arc-walk utility (TDD, pure function, easy red→green)
2. **41.4** — curved-fixture invariant test (written RED before fix)
3. **41.2 + 41.3 paired** — parallelogram builder + chunker integration. Makes 41.4 go GREEN. Same commit.
4. **41.5** — downstream verification (typecheck + tests + probes)
5. **41.6** — wh00p visual verification + close

## Out of scope

- Option B (curved ribbon ramp with N>4 vertices) — bigger blast
  radius (RampRenderer + RampTrailGL rewrite). Defer unless probe 21
  shows interior bulge on Option A.
- Per-pixel anti-aliasing of the seam — polish.
- Multi-layer (3+) seam stacks — theoretical, file separately if
  needed.

## Risks

1. **Sparse sample density near seams.** If a seam falls between
   sample[i] and sample[i+1] when sampleSpacing > seamDepth, arc-walk
   linear interp may be slightly off-curve. Mitigation: real tracks
   have sampleSpacing << seamDepth; document in 41.1 NOTES.
2. **The parallelogram still doesn't bulge.** For tracks with extreme
   curvature at seams (κ × seamDepth ≫ 1 radian), the parallelogram
   interior between v0-v3 and v1-v2 is straight but the centerline
   curves. Bulge ≈ seamDepth² × κ / 8 ≈ 1.2 units on wh00p. Sub-pixel.
   If extreme curvature shows up, revisit Option B.
3. **`generateOpenRibbon` API change.** Adding optional params is
   non-breaking but expands surface. Mitigation: defaults preserve
   current behaviour exactly.

## Critical files

- `src/editor/LayerChunker.ts:96` — `generateOpenRibbon` gains tangent
  overrides
- `src/editor/LayerChunker.ts:209` — `buildSeamPolygon` deleted →
  `buildSeamParallelogram` added
- `src/editor/LayerChunker.ts:269` — `chunkByLayer` `seamsByIdx`
  uses arc-walk
- `src/editor/__tests__/LayerChunker.arcWalk.test.ts` — new unit test
  for 41.1
- `src/editor/__tests__/LayerChunker.test.ts` — new curved-fixture
  invariant test (41.4)
