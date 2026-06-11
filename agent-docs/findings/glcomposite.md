# GL Composite Chain — E44 findings

## Why

Safari's Canvas2D runs much of the composite blend chain
(`multiply`/`screen`/`source-in` + large-canvas `drawImage`s) on CPU paths
that Chrome GPU-accelerates — the architecture-level ceiling identified in
the 2026-06-11 perf analysis. E44 moves that chain to WebGL2.

## Architecture (v1, shipped)

- The main canvas stays Canvas2D. An offscreen WebGL2 canvas
  (`GLCompositor`) renders the per-layer composite; the result lands on the
  main ctx as ONE `drawImage` per frame. Backgrounds, cars, particles,
  decorations, popups, minimap, and the post-everything atmosphere tint stay
  on the main ctx (z-semantics unchanged).
- **Direct quads:** layer surfaces (static textures, content-AABB-sized per
  E43), trail tiles (dirty-flagged via a `TiledCanvas` paint listener),
  receiver-shadow masks (`multiply`), the night lit overlay.
- **Scratch batches:** vector passes (ramps, mountains, lamp posts,
  collectibles) keep their Canvas2D rasterization, drawing into one shared
  viewport scratch flushed as a quad at blend boundaries
  (`GLCompositeChain`). `source-over`/`lighter` associativity and the
  multiply-mask identity (2D multiply onto transparent ≡ source) make the
  batching exact. Empty-batch guard: passes only request the scratch when
  the layer actually has content.
- **Night lit overlay:** the static baked lit canvas uploads once; a
  viewport-sized framebuffer renders [lit quad → car-shadow hull carves →
  P088 mixed-parallax ramp carves] as `destination-out` fans, then
  composites `screen` × nightStrength. Carve geometry is shared verbatim
  with the 2D path (`ShadowRenderer.computeCarShadowCarves`).

## Blend mapping (premultiplied)

| Canvas2D | GL blendFunc | Notes |
|---|---|---|
| source-over | ONE, ONE_MINUS_SRC_ALPHA | exact |
| lighter | ONE, ONE | exact |
| screen | ONE, ONE_MINUS_SRC_COLOR | exact |
| multiply | DST_COLOR, ONE_MINUS_SRC_ALPHA | exact on covered dest; uncovered (transparent) dest passes source through — matches Porter–Duff |
| destination-out (carves) | ZERO, ONE_MINUS_SRC_ALPHA | exact |

## Measured

- **Parity** (probe `24-glcomposite-parity`, in-page A/B): noon mean |Δ| ≤
  0.001/channel, midnight ≤ 0.025, outlier pixels 0.00% on autofig8
  (multi-layer + mountains + lamps + bridge shadows) and ramp-eval (warp).
- **Steady-state texture uploads:** 2–13/frame (scratch batches + repainted
  shadow masks + fadeOut-dirtied trail tiles); static surfaces and lit bakes
  upload once.
- **Desktop perf (M4, Chrome):** 2D 0.12 ms/frame vs GL 0.17 ms/frame —
  GL is ~0.05 ms SLOWER on desktop Chrome, whose Canvas2D is already
  GPU-backed; the upload overhead isn't bought back. This is the honest
  desktop result. The win hypothesis is mobile Safari, where the 2D blend
  chain is CPU-bound — **unverified until a real-device run**: drive on the
  iPhone with `?debug=1` and compare `compositeBreakdown.glMs` (chain on)
  vs `composite` (chain off via `?glcomposite=0`).
- **Probe suite:** with the chain forced on, 11 pass / 8 fail vs the 2D
  baseline's 10/9 — `09-mountain-brush` (flaky/pre-broken in 2D) passed
  under GL in one run; every lighting/ramp pixel probe green both ways.
- **Context-loss drill** (probe 24): one forced loss → same-frame Canvas2D
  fallback, renders correctly; restore → chain resumes (glFramesTotal
  advances); second loss → permanent latch (`glChainFailed`), still
  rendering via 2D. No reload needed at any step.

## Rollout

Default **ON** when WebGL2 is available (`?glcomposite=0` is the escape
hatch; `window.__SWAYTRACE_GLCOMPOSITE__` is the runtime A/B toggle).
Rationale: pixel-parity is verified, the desktop cost is negligible
(~0.3% of a 60 fps budget), a single continuously-exercised code path
catches regressions, and the architecture targets Safari. If real-device
numbers come back negative, flip the default in `PerfFlags.isGLCompositeEnabled`.

## Open questions for v2

- Full-GL main canvas (cars, particles, backgrounds as GL sprites) — only
  if v1 device numbers justify it; removes the per-frame GL→2D blit and the
  atmosphere tint's main-ctx multiply.
- Subrect texture uploads (`texSubImage2D`) for trail tiles and the scratch
  dirty-AABB — bounds upload cost to content size instead of viewport size.
- Collectible orb internal `lighter` glow inside a source-over scratch batch
  differs where the glow overlaps the road (collectibles are disabled by
  default, P070); split like the lamp glow if re-enabled.
- Texture cache eviction is a blunt clear-at-64; LRU if rebake-heavy editor
  sessions ever show upload churn.
