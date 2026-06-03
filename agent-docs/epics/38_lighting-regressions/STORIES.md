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
- [ ] Extend `20-wh00p-lighting.mjs` to dump three NEW overlay PNGs
  per run:
  - `overlay-night-shadows.png` — projected per-lamp shadow polygons
    (the actual occluder geometry sent into PointLightGL) drawn as
    semi-transparent strokes over the L=0 lit canvas, color-coded
    per layer (L=1 chunks one color, L=2 chunks another, ramps a third).
  - `overlay-day-bridge-shadow.png` — at noon, capture a composite
    screenshot focused on a bridge crossing on wh00p, then overlay
    the `polygonsPath` that `drawShadowsForReceiver` builds for
    L=0 (red stroke) AND the `surface` mask alpha channel (blue
    stroke). Reveals whether the cast polygon (a) exists, (b) lands
    on the L=0 surface mask, (c) survives the destination-in clip.
  - `overlay-surface-mask-L0.png` — alpha channel of the L=0 layer
    canvas at the same camera. Shows EXACTLY what the destination-in
    clip would preserve.
- [ ] Add programmatic accessors to `WorldRenderer` /
  `ShadowRenderer` exposing the per-layer `polygonsPath` after a
  render frame (the path object or its world-coords list — whichever
  is cheaper for the probe to consume).
- [ ] Add an accessor on `Track` for `getLayerSurfaceCanvas(L)` if
  it doesn't already exist as a public method.
- [ ] Run probe on wh00p, commit the three overlay PNGs as the
  baseline for the investigation. No source change beyond the
  accessors / probe — this story is **pure instrumentation**.

### 38.2 Investigate from the overlays

ACs:
- [ ] Look at `overlay-day-bridge-shadow.png` and the three layers
  it shows. Write findings into `agent-docs/epics/38_lighting-regressions/NOTES.md`:
  - Does `polygonsPath` contain bridge geometry at all? (rules out
    hypothesis 2/4/5)
  - Does the projected polygon land on a region with alpha in
    `surface`? (rules out hypothesis 1)
  - Does the multiply composite at alpha 0.45 actually darken the
    output, or is the multiply happening but the destination is
    already that dark? (rules out hypothesis 3 + 7)
- [ ] Look at `overlay-night-shadows.png` at the BLUE / RED locations
  the user marked. Write findings to NOTES.md:
  - Are per-lamp shadow polygons actually projected over the area
    of the RED rectangle? (gap in shadow = either no projected
    polygon there, or a polygon-clipping subtraction removed it)
  - Does the BLUE dark-stripe area correspond to a chunk polygon
    that extends past the ramp, OR to a projected shadow polygon
    from a chunk at the bridge layer that lands there?
- [ ] **NO code fix in this story.** Just bind the visible artifact
  to a specific code path with evidence.

### 38.3 Fix daytime bridge shadow (Bug B)

ACs:
- [ ] Implement the fix the investigation in 38.2 identified. Likely
  shapes:
  - If `surface` mask wrong → fix `maskBakedToRoad` or `layerCanvases.get(L)`.
  - If `extraLayerForRender` wrong → fix at the source in
    `Track.applyExtraRegions` or `LayerChunker`.
  - If `frameShadowStrength` regressed → fix in `DayCycleManager` or
    `Game` wiring.
- [ ] At noon, the wh00p composite shows a clearly visible bridge
  shadow on the L=0 road (verifiable in `overlay-day-bridge-shadow.png`
  AND the live composite screenshot from the probe).
- [ ] Probe `20-wh00p-lighting` extended with a pixel-difference
  assertion: at noon, a sample on the L=0 road in the projected
  bridge-shadow area is at least 15% darker than the same world
  position 60 units off the projected shadow strip.
- [ ] No regression of night lit canvas (compare `litCanvas-L0.png`
  before/after the fix).

### 38.4 Fix night chunk-seam artifacts (Bug A)

ACs:
- [ ] Based on 38.2's evidence, fix the actual cause of the BLUE / RED
  artifacts. **If the cause is chunker overshoot**, the snap MUST be
  isolated to ONE consumer at a time (occluder geometry OR mask
  geometry, not both at once) so its visual effect can be attributed.
  **If the cause is something other than chunker overshoot** (more
  likely given P105/P106 failed), implement that fix instead.
- [ ] The L=0 lit canvas of wh00p, compared against the user's
  annotated baseline (image dated 2026-06-03), shows:
  - No light leak inside the RED rectangle (bridge correctly occludes).
  - No dark stripe at the foot of the ramp inside the BLUE rectangle
    (chunk shadow stops at the ramp polygon's near edge).
- [ ] Probe `20-wh00p-lighting` extended with a pixel-difference
  assertion that **specifically samples the RED + BLUE areas**
  (centroids recorded in NOTES.md from 38.2) and verifies the
  expected brightness pattern.
- [ ] No new visual artifacts elsewhere on wh00p — verified by
  side-by-side diff of `litCanvas-L0.png` against the post-P104
  baseline (which is also the pre-investigation state since P105/P106
  were reverted).

### 38.5 Lock the fixes with the existing probe suite

ACs:
- [ ] Probe `13-ramp-lighting.mjs` and `11-lighting-eval.mjs` still
  pass after the changes.
- [ ] Probe `20-wh00p-lighting.mjs` runs in one pass: night + noon
  + the BLUE/RED point checks all green.
- [ ] PATCHES.md note added to the P105/P106 tombstones pointing at
  E38 as the proper resolution.

## Out of scope

- Per-lamp colour temperature, flicker, animation (E27 / E29 territory).
- Restructuring the lit-canvas → composite pipeline (E26 already did
  the verification scaffolding).
- The "trails follow ramp diagonal geometry" task (#112) — different
  area of code, separate epic.
- The "ramps always look shadowed" task (#107) — believed fixed via
  P087 / P088, but if 38.2 surfaces it as still broken, re-open it
  here.
