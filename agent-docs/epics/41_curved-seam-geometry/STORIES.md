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
- [x] New `arcWalkFromSample` + `centerlineTangentAt` helpers in
  `LayerChunker.ts`. Pure functions, wrap-aware.
- [x] Unit tests in `LayerChunker.arcWalk.test.ts`: 8/8 green
  (walk by 0, walk by spacing, quarter-circle on R=100, tangent ⊥
  radius, negative deltaArc, wrap forward + backward, fractional
  walks).

### 41.4 — Curved-fixture invariant test

ACs:
- [x] New `E41.4 — shared-vertex invariant on a CURVED centerline`
  describe block in `LayerChunker.test.ts`. S-shape fixture (two
  opposite-curvature arcs, layer transitions mid-arc to maximise
  tangent rotation across the seam).
- [x] Asserts no chunk polygon vertex lies strictly inside any ramp
  polygon (0.5 unit corner-coincidence tolerance). RED on pre-E41.2
  code (4 violations of depth ~15 world units); GREEN after the
  paired fix.

### 41.2 + 41.3 — `buildSeamParallelogram` + chunker arc-walk integration (paired)

ACs:
- [x] `buildSeamParallelogram(loXY, loTangent, hiXY, hiTangent, halfWidth)`
  added; `buildSeamPolygon` deleted. v0..v3 vertex order preserved.
- [x] `generateOpenRibbon` gains optional `startTangent` / `endTangent`
  params (overrides only at i=0 / i=length-1; defaults to old behaviour).
- [x] `chunkByLayer` `seamsByIdx` uses `arcWalkFromSample` for both
  fromSideEdgeXY/Tangent and toSideEdgeXY/Tangent; the per-run
  `generateOpenRibbon` call passes the incoming-seam toSideTangent
  and outgoing-seam fromSideTangent.
- [x] E40.5 straight-fixture invariant still passes (κ=0 →
  parallelogram reduces to rectangle).
- [x] E41.4 curved-fixture invariant GREEN.
- [x] E18.2 fraction-multiplier test still green.
- [x] Bonus fix: `sampleSpacing` calc switched from sum/N
  (which incorrectly included a bogus wrap edge for linear unit-test
  fixtures) to sum-without-wrap / (N-1) — equivalent for production
  arc-length-uniform closed centerlines, robust for test fixtures.

### 41.5 — Verify no downstream regressions

ACs:
- [x] RampRenderer, RampTrailGL, LayerTransitionController — zero
  source changes. Parallelogram is still 4 vertices in v0..v3 order
  so the existing `poly[0..3]` indexing and 4-corner GL buffer
  assertions work without modification.
- [x] All Track tests green (fig8 simulator, geoLayerSnap, extras
  accessors).
- [x] All lighting probes green: 11/12 lighting-eval, 13/3
  ramp-lighting, 20 wh00p-lighting (16/16 lamps + noon shadow +
  ramp feet 2/2 + bake 0.5ms), 21 screenspace-bug-inspector.
- [x] Full test suite 383/386 (baseline 3 Score failures).
- [x] Build + typecheck clean.

### 41.6 — Visual verification + close

ACs:
- [x] Probe 21 captured at (5430, 2200) wh00p bridge centroid and
  (5847, 3559) BLUE/ramp location. Overlay at (5847, 3559) shows
  the ramp polygon is now a tilted PARALLELOGRAM (green low-edge
  and magenta high-edge at slightly different orientations — the
  E41 fix in action). Chunk outlines meet the ramp at shared edges.
- [x] PROGRESS.md + EPICS.md updated.
- [x] PATCHES.md tombstones for P105/P106 already pointed at E40;
  the underlying structural fix is E40 + E41 combined (E40 unified
  the geometry, E41 made it correct on curves).
- [ ] **User gameplay verification (open).** User to drive wh00p
  on the curved bridge sections and confirm the seam visuals are
  clean. Deferred — user runs locally.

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
