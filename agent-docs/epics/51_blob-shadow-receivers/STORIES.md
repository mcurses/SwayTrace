# E51 — Mountains & props receive shadows

**Goal:** shadows cast by taller casters (mountains, bridges, other props/models) land ON
mountain and prop silhouettes, not only on the road/ramp. A tall mountain should darken a
shorter one beside it; a bridge should darken a prop under it; a mountain self-shadows up its
slope. Today blobs only CAST — the shadow mask is clipped to the road, so nothing lands on a
blob.

## Current state

- `ShadowRenderer.drawShadowsForReceiver(L)` builds a per-layer shadow MASK from all casters
  strictly above L (mountain/model blobs, bridge chunks, cars) via the E49 `ShadowMask`
  monotonic-darken accumulator, clips it to the **road** surface (`destination-in`), and
  multiply-composites onto the road. Then the per-layer loop fills the layer's blobs
  (`getMountainBlobsForLayer(L)`, each with a cached `Path2D`) ON TOP — receiving no shadow.
- Props (sliced models) reuse the blob pipeline (E45), so blob-receivers cover them too.

## Approach

The caster set for a blob receiver at layer L is identical to the road receiver at L (casters
strictly above L). So reuse the same caster-mask, just clip it to the blob silhouettes instead
of the road, and composite AFTER the blob fill.

1. Extract the caster-mask build (the per-caster `ShadowMask` accumulation of casters above L)
   from `drawShadowsForReceiver` into a shared helper — pure code move, existing probes
   (11/14/24/…) stay green as the guard.
2. New `drawShadowsOntoBlobs(L, blobPaths, …)`: build the same caster mask, clip it to the
   union of the layer's blob paths, multiply onto ctx. Casters strictly above L → a mountain's
   own higher blobs self-shadow its lower slope; nothing at ≤ L shadows it.
3. Wire it into the composite loop right after the per-layer blob fill. Gate OFF under
   `isLowPerfMobile()` (it's eye-candy; mobile already skips heavy passes).

## Performance

The mask is viewport-culled per caster (E49/P054). v1 rebuilds the mask for the blob pass
(the road pass already built+consumed its own), so blob-bearing layers pay the caster-mask
build twice. Acceptable (shadows ~0.45ms, only blob layers pay, desktop-only via the gate). If
`compositeBreakdown` shows a spike, fold into a build-once/composite-twice (stash the unclipped
mask from the road pass) — noted as a follow-up, not v1.

## Findings Reference

- `src/render/ShadowRenderer.ts` — `drawShadowsForReceiver` (mask build ~160-371), `ShadowMask`.
- `src/render/CompositeRenderer.ts` — per-layer blob fill (~548-583), the `drawShadowsForReceiver`
  call (~530); the new blob-receiver call goes right after the fill loop.
- `agent-docs/findings/shadow-physics.md` §10 (monotonic-darken contract) + §11 (car shadow).

## Non-Goals

- True volumetric / per-slice 3D self-shadowing of a model — the blob is a 2.5D silhouette; a
  flat projected shadow on it is an approximation (good enough).
- The night lamp-shadow path (separate candidate).
- Changing how blobs CAST (E49, unchanged) — this is only about blobs RECEIVING.

## Stories

### S51.1 — Extract the caster-mask build (pure code move)

**ACs:**
- [ ] The caster-mask accumulation (feature ellipses + per-blob + per-chunk + car sweep, via
  `ShadowMask`, for casters strictly above L) is extracted into a reusable helper that returns
  the built mask (or its caster paths). `drawShadowsForReceiver` uses it and is behaviour-
  identical (clip-to-road + multiply unchanged).
- [ ] Pure code move — no new tests; existing shadow probes (11/14/24/27/28/30) + jest stay at
  baseline. Call this out in NOTES per the Code Move Exception.
- [ ] `build`/`typecheck`/`lint`/tests green.

### S51.2 — Blob-receiver pass + wire into the composite loop

**ACs:**
- [ ] `drawShadowsOntoBlobs(ctx, L, blobPaths, …)` builds the casters-above-L mask via the
  S51.1 helper, clips to the union of the layer's blob silhouettes (`destination-in`), and
  multiplies onto ctx. Mock-ctx unit test: source-over per caster, destination-in to the blob
  union, single multiply.
- [ ] Wired into the composite loop after the per-layer blob fill; gated OFF under
  `isLowPerfMobile()`. Works in both the 2D and GL-chain composite paths.
- [ ] `build`/`typecheck`/`lint`/tests green; existing probes no regression.

### S51.3 — Verify + perf + docs + self-rate

**ACs:**
- [ ] Probe (`33-blob-receives-shadow`): a tall caster over/beside a shorter mountain or prop
  darkens the shorter blob's silhouette vs the same blob with no caster above it (toggle).
  Not-vacuous.
- [ ] Perf: `compositeBreakdown` shadow ms on a mountain-heavy track stays within a sane bound
  (document the delta); confirm the mobile gate skips it.
- [ ] `shadow-physics.md` updated (blobs as receivers); full probe suite no new regressions.
- [ ] Self-rate appended; any dimension ≤ 2 blocks the next epic.
