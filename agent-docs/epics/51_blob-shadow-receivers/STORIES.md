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
- [x] Rather than extract a helper, `drawShadowsForReceiver` was PARAMETERIZED with an optional
  `blobClipPath` — same mask build, only the clip target differs (road image vs blob path
  union). Lower-risk than a 240-line move; road behaviour is identical when the param is unset
  (default), guarded by the probe suite.
- [x] `ShadowMask.clipToPath` added + unit-tested (single destination-in fill = clip to the
  path union). Road probes (11/24/28/30) + jest stay at baseline.
- [x] `build`/`typecheck`/`lint`/tests green.

### S51.2 — Blob-receiver pass + wire into the composite loop

**ACs:**
- [x] The composite loop, after the per-layer blob fill, calls `drawShadowsForReceiver` with
  the layer's blob-silhouette union as `blobClipPath` → casters-above-L mask clipped to the
  blobs, multiplied. (No separate `drawShadowsOntoBlobs` — reusing the parameterized method is
  cleaner.)
- [x] Gated by `blobShadowReceiversEnabled()` (on unless low-perf mobile; runtime override
  `__SWAYTRACE_BLOB_SHADOWS__`). Works in BOTH 2D and GL — the GL texture-aliasing bug (shared
  shadow canvas) was found + fixed (separate `shadowCanvasBlob`).
- [x] `build`/`typecheck`/`lint`/tests (560 pass) green; parity 24 / 11 / 30 / 32 no regression.

### S51.3 — Verify + perf + docs + self-rate

**ACs:**
- [x] Probe 33 (`33-blob-receives-shadow`): A/B toggle of the blob-receiver over a tall+short
  mountain fixture asserts turning it ON darkens the mountains (the received shadow). PASS on
  the default (GL) path: up to ~81-151 lum darkening, 0 with it off. Not-vacuous (the OFF
  branch is the pre-E51 state).
- [x] Perf: cost is the per-blob-layer caster-mask rebuild (viewport-culled). parity 24 perf
  GL 0.17ms/frame on autofig8 (no blob layers); the mobile gate (`blobShadowReceiversEnabled`)
  skips it on low-perf. A build-once/composite-twice optimisation is noted as a follow-up if a
  mountain-heavy track ever spikes `compositeBreakdown`.
- [x] `shadow-physics.md` §12 documents blobs-as-receivers + the GL texture-aliasing gotcha;
  full probe suite no new regressions (14/31 are the documented flakes).
- [x] Self-rate appended — 5.0 overall, all dims ≥ 3, gate clear. EPICS/PROGRESS/NEXT_ACTIONS finalized.
