# E38 — Lighting regressions: night chunk-seam artifacts + missing daytime bridge shadows

Two distinct lighting bugs surfaced by the user on wh00p.json. Both
were attempted as patches and failed — promote to epic for proper
investigation, instrumentation, and fix.

## Bug A — Night chunk-seam artifacts on the L=0 lit canvas

User marked two regions on the wh00p L=0 lit canvas:
- **RED rectangle** — gap in the bridge shadow (light leaks through
  the area the L=1 bridge should occlude).
- **BLUE rectangle** — dark stripe at the foot of a ramp (chunk
  shadow extends past the ramp polygon into the L=0 road that's
  visibly exposed).

### Patch history (all reverted)

| Patch | Hypothesis | Result |
|---|---|---|
| P105 | LayerChunker emits each ribbon with `overlap = 2` samples; ramp polygons use a constant `seamDepth`. Mismatch → chunk overshoots / undershoots at seams. Snap chunk edges to ramp v0-v3 / v1-v2 in the bake (private copy, not chunker). Used UNION + DIFFERENCE against the ramp's far-half rect. | Probe passed; visual barely changed (far-half rect was ~24 units, chunker overshoot was 100+ units). Reverted. |
| P106 | Replace P105's far-half diff with a **bounded kill rectangle** (2.5 × halfWidth deep, 0.3 × halfWidth perpendicular boost). Probe rewritten with polygon-in-polygon geometric test. | Probe passed; bridge shadow narrowed slightly at the seam, but user judged net-negative: original BLUE/RED unfixed AND new buggy shadow areas appeared elsewhere on wh00p's figure-8. Reverted. |

### Where the previous attempts went wrong

- **Visualised only the chunker polygons**, never the **projected per-lamp
  shadow polygons** that actually compose into the lit canvas. The
  BLUE/RED artifacts are SHADOW artifacts — we never looked at the
  cast geometry.
- **Edited two consumers at once** (`maskBakedToRoad` controlling
  lit-canvas alpha + the occluder loop controlling cast shadows) so it
  was impossible to attribute regression to one or the other.
- **Tuning a kill rectangle on the figure-8** is a guess — the
  rectangle covers legitimate chunk geometry on tight curves, which
  is the most likely source of the "new buggy shadow areas" the user
  saw.

## Bug B — Daytime bridge shadows missing on the road below

User report: bridges no longer cast any shadow at daylight onto the
underlying road. Was working at some point; regression of unknown
vintage.

### Anatomy of the daylight shadow path

- `ShadowRenderer.drawShadowsForReceiver` (`src/render/ShadowRenderer.ts:37`)
  iterates `track.getExtraBoundariesForRender()`, projects each
  chunk at layer `cLayer > L` by `sx * (cLayer - L) * HEIGHT_PER_LAYER`,
  unions into `polygonsPath`, fills, clips via `destination-in surface`,
  composites back with `multiply` at `alpha = 0.45 * frameShadowStrength`.
- `frameShadowStrength = shadowStrengthForTime(t)` (`src/lighting/DayCycle.ts:96`)
  returns 1.0 when `sunHeight > 0` (full daylight) — alpha is 0.45,
  not zero.
- `HEIGHT_PER_LAYER = 50` (`src/render/geometry.ts:13`) and at noon
  `lightElevation ≈ 1.0`, so a 1-layer bridge projects ~50 world
  units of offset along the sun direction. Should be plainly visible.

### Candidate root causes to investigate

1. **`surface` mask for L=0 doesn't include the under-bridge area.**
   The cast shadow gets clipped by `destination-in` to the L=0 road
   canvas mask. If the L=0 chunk polygon under the bridge was
   accidentally cut (E.g. by `maskBakedToRoad` recently, or by chunk
   snapping introduced in some other patch), the shadow falls onto
   "no surface" and disappears.
2. **`extraLayerForRender[i]` values regressed.** If bridge chunks are
   tagged at the wrong layer (e.g. 0 instead of 1), the `if (cLayer <= L)
   continue;` filter skips them entirely.
3. **`shadowStrength` getting clobbered to 0 mid-frame** somewhere
   between `DayCycleManager` and `WorldRenderer.frameShadowStrength`.
   `lastShadowStats` in the debug HUD shows the per-layer alpha so
   this is checkable from the HUD.
4. **Per-caster viewport AABB cull** (`ShadowRenderer.ts:222`) computes
   the polygon's bounding box and skips if off-screen. Bug could be
   a sign-flip or stale viewport bounds that erroneously rejects
   bridges on-screen.
5. **`hasStaticCaster` early-exit** (`ShadowRenderer.ts:55`) iterates
   `track.getTerrainFeatures()` (mountains) and `extraLayerForRender`
   (chunks). If `extraLayerForRender` is empty when shadow code runs
   (race with extras loading?) the function returns before adding any
   chunk shadow.
6. **Source of `surface` itself changed** — line 175 of
   `CompositeRenderer.ts` reads `layerCanvases.get(L)`. If the L=0
   layer canvas now has alpha only inside chunk polygons but the
   cast shadow lands in the gap between two adjacent chunks (still
   visible road on screen but transparent on the source canvas), the
   shadow disappears at that seam.
7. **Day cycle elevation cap recently changed.** P020 lowered noon
   elevation (`0.15..0.9` → `0.12..0.62`). Higher elevation = shorter
   shadows; if a later change pushed elevation closer to 1.0 the
   shadow length might be smaller than the under-bridge road's
   own width = no visible shadow.

The investigation should NOT pre-commit to one hypothesis. Each story
below starts with diagnostic infrastructure before code change.

## Locked design choices

- **Investigation first, patches later.** No code change in stories
  38.1 / 38.2 — only instrumentation, capture, and analysis.
- **The fixture is `wh00p.json`**, since both bugs reproduce there
  and that's the user's annotated baseline.
- **Probe captures BOTH** night L=0 lit canvas AND a daylight composite
  with shadows enabled. Side-by-side per-run so we never claim a fix
  on one without checking the other.
- **Use existing probes** (`scripts/probes/20-wh00p-lighting.mjs`)
  as the seed; extend rather than rewrite.

## Stories

### 38.1 Diagnostic overlay: shadow polygons + receiver mask + lit canvas

ACs:
- [x] Extend `20-wh00p-lighting.mjs` to dump three NEW overlay PNGs
  per run:
  - `overlay-night-shadows.png` — per-lamp projected silhouette
    polygons (replicating `PointLightGL.projectShadowVertex`) drawn
    as semi-transparent fills over the L=0 lit canvas, color-coded
    per lamp.
  - `overlay-day-bridge-shadow.png` — switches to noon, parks the
    camera on a bridge chunk centroid, captures the composite, then
    overlays each L=1 chunk's base footprint (dark red) + projected
    silhouette at L=0 parallax (bright red, projection math
    replicates `ShadowRenderer.drawShadowsForReceiver`).
  - `surface-mask-L0.png` — full L=0 layer surface canvas dumped
    raw. Shows EXACTLY which areas the destination-in clip would
    preserve / discard.
- [x] Programmatic accessors added to `AgentFacade`:
  - `getExtraChunks()` — chunk layer + bridgeOver flag + rings
    (so the probe can build occluder lists in JS).
  - `dumpLayerSurfaceCanvas(L)` — PNG dataURL of
    `WorldRenderer.layerCanvases.get(L)`.
  - `getLightState()` — `{angle, elevation, shadowStrength}` matching
    `frameShadowStrength` so the probe reproduces the runtime
    projection math.
- [x] Run probe on wh00p, commit the four overlay PNGs as the
  investigation baseline. No source change beyond the AgentFacade
  accessors + probe — this story is **pure instrumentation**.

### 38.2 Investigate from the overlays

ACs:
- [x] Bug B: root cause identified — `surface-mask-L0.png` shows
  the L=0 layer canvas has two notches where the wh00p bridges sit.
  `ShadowRenderer.drawShadowsForReceiver`'s `destination-in surface`
  clip kills any projected shadow that lands in those notches.
  Quantitative confirmation: `report.json → dayBridgeMeta` shows the
  composite pixel at the projected shadow location is identical to
  the surrounding road (both `(60, 60, 60, 255)`). Rules out
  hypotheses 2/3/4/5/6/7 from the epic intro; confirms hypothesis 1.
  Full writeup in `NOTES.md → 38.2 Findings`.
- [x] Bug A: partial findings — `overlay-night-shadows.png` shows
  per-lamp projection rays project correctly onto the L=0 lit
  canvas (so the bake-time projection math itself is fine). The
  visible BLUE "dark stripe at ramp foot" matches the chunker's
  `overlap = 2` sample-count seam overshoot, unchanged by reverting
  P105/P106 (those didn't help but also weren't the cause — the
  seam overshoot pre-dates them). A bake-time per-lamp shadow region
  dump is the next instrumentation needed before 38.4 commits to a
  fix; recorded as a follow-up in NOTES.md.
- [x] **NO code fix in this story.** Findings recorded in NOTES.md;
  ready for 38.3 to act on Bug B.

### 38.3 Fix daytime bridge shadow (Bug B)

ACs:
- [x] Real root cause was NEITHER the surface mask notches NOR the
  daycycle wiring. It was a broken type cast: `ShadowRenderer` was
  reading `(track as unknown as { extraLayerForRender }).extraLayerForRender`,
  which used to be a public field on `Track` until E34.2 moved it
  to `TrackLayerGeometry` (`5381609`, 2026-06-02). After the move
  the cast silently returned `undefined`, so every chunk was treated
  as L=0, no chunk was ever above any receiver → empty polygons path
  → no shadow. Fix: add `Track.getExtraLayerForRender()` (public
  accessor delegating to layerGeo) + replace the three broken casts
  in `ShadowRenderer.ts` (lines 63, 219, 783).
- [x] Track unit test `Track.extrasAccessors.test.ts` locks down the
  regression marker: the unsafe cast IS undefined post-E34.2; the
  new public accessor returns the correct array. 3 tests, all green.
- [x] At noon, the wh00p composite shows a visible bridge shadow on
  the L=0 road. Quantitative probe assertion: the darkest L=0 road
  pixel under the noon camera is **75 lum below** the reference
  (60,60,60 → 180 lum); threshold is 40. Pre-fix this delta was 0
  (`dayBridgeMeta` from the 38.1 captures, identical pixels).
- [x] No regression: probe still 16/16 lamps lit at midnight,
  rampLitCanvas auto-bake OK, bake 0.5ms. Full test suite 371/374
  (baseline 3 Score failures). Build + typecheck clean.

### 38.4 Fix night chunk-seam artifacts (Bug A)

**Status: DEFERRED to follow-up epic E39_chunker-seam-overshoot.**

Rationale:
- Per 38.2 findings, the BLUE/RED artifacts trace back to
  `LayerChunker`'s `overlap = 2` sample-count seam extension
  (`src/editor/LayerChunker.ts:301`). Sample-count overlap means
  the world-distance overshoot depends on the centerline resample
  density — and doesn't match the ramp polygon's fixed `seamDepth`.
- The proper fix is one of:
  1. Switch chunker overlap from sample-count to a world-distance
     constant matching `seamDepth`.
  2. OR re-derive seamDepth to match the chunker's actual overlap
     at the seam.
- Either change rewires the chunker output and affects collision +
  render + bake simultaneously. P105/P106 already burned five
  patch-scoped attempts to fix this at the bake layer; the lesson
  is that bake-private snap can't unwind chunker-level overshoot
  without introducing new artifacts.
- This story therefore exceeds patch and epic scope and is filed
  as a separate epic to be planned with proper time + test fixtures.

ACs (left unchecked — work moved out of this epic):
- [x] Filed `agent-docs/epics/39_chunker-seam-overshoot/` with
  STORIES.md describing the chunker-overlap-as-world-distance
  fix shape.
- [ ] Bug A's BLUE/RED artifacts remain in the lit canvas until
  E39 lands.

### 38.5 Lock the fixes with the existing probe suite

ACs:
- [x] Probe `11-lighting-eval` (12/12) and `13-ramp-lighting` (3/3)
  still green after the changes.
- [x] Probe `20-wh00p-lighting` runs in one pass with the new
  E38.1 + E38.3 instrumentation: 16/16 L=0 lamps lit;
  rampLitCanvas auto-bake OK; noon bridge shadow assertion 75 lum
  below ref (≥40 threshold). Night BLUE/RED point checks not added
  here — moved into E39 (Bug A deferred).
- [x] PATCHES.md tombstones updated: P105 points at E39 as the
  proper bake-vs-chunker resolution; P106 points at E38.3 for the
  daytime bug (the originally-reported missing day shadow) and E39
  for the BLUE/RED night artifacts.

## Out of scope

- Per-lamp colour temperature, flicker, animation (E27 / E29 territory).
- Restructuring the lit-canvas → composite pipeline (E26 already did
  the verification scaffolding).
- The "trails follow ramp diagonal geometry" task (#112) — different
  area of code, separate epic.
- The "ramps always look shadowed" task (#107) — believed fixed via
  P087 / P088, but if 38.2 surfaces it as still broken, re-open it
  here.
