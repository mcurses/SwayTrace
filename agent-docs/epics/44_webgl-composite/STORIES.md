# E44 — WebGL Composite Renderer

**Goal:** move the per-frame composite chain (layer-surface blits, trail tile blits, shadow mask, night lit overlay, atmosphere tint — today a Canvas2D `drawImage` + `multiply`/`screen`/`source-in`/`lighter` blend chain) onto the GPU via WebGL2, with automatic fallback to the existing Canvas2D path. Safari's Canvas2D serializes much of this blend work on the CPU; the same chain as textured quads + shader blends is near-free on an iPhone GPU. Precedents in-repo: `RampTrailGL`, `PointLightGL`.

**Architecture (v1):** the main canvas STAYS Canvas2D. A new offscreen WebGL2 canvas (viewport-sized) renders the per-layer composite; the result lands in the main ctx as ONE `drawImage`. Vector content that Canvas2D rasterizes well (mountain blob paths, lamps, collectible orbs, ramp warps, shadow masks) keeps its existing rasterization code but draws into reusable viewport-sized scratch canvases that are uploaded as textures and inserted into the GL pass in correct z-order. Backgrounds, cars, particles, decorations, popups, minimap stay on the main ctx exactly as today (they draw before/after the composite, so z-order is preserved).

**Rollout:** `?glcomposite=1|0` URL flag; default ON when WebGL2 is available AND the parity probe has been verified; any GL failure (context loss ×2, shader compile fail) flips the session permanently back to Canvas2D.

## Findings Reference

- `src/render/CompositeRenderer.ts` — the per-layer loop to be mirrored in GL (P127 cull applies identically).
- `src/render/ShadowRenderer.ts` — already rasterizes the shadow mask into a screen-sized scratch canvas; ideal texture source.
- `src/render/RampTrailGL.ts` + `src/render/PointLightGL.ts` — existing WebGL2 shader/canvas conventions to follow (context handling, probe-friendly debug counters).
- `src/render/layerCull.ts` — `visibleWorldRect` / parallax math reused for quad transforms.
- Blend mapping: `source-over` → premultiplied `ONE, ONE_MINUS_SRC_ALPHA`; `multiply` / `screen` → `blendFunc`/`blendEquation` combos or a two-texture shader where fixed-function can't express it; `lighter` → additive `ONE, ONE`.

## Non-Goals (this epic)

- Porting vector rasterization (metaball fills, shadow path geometry) to GL primitives — they stay Canvas2D-rasterized, GL-composited.
- Converting the MAIN canvas to WebGL (v2 candidate, only if v1 measurements justify it).
- WebGPU.
- Touching the physics/game loop.

## Stories

### S44.1 — GLCompositor scaffolding + transform math

**ACs:**
- [ ] New pure module `src/render/gl/compositorMath.ts`: builds the 3×3 (or 4×4) quad transform for a world-rect texture under `(worldScale, factor, pivot, canvasCenter)` — must reproduce `CompositeRenderer`'s `setTransform` semantics exactly. Unit tests cover factor=1 (camera-translate equivalence), factor>1, factor<1, and the screen-position of a known world point matching the Canvas2D formula.
- [ ] New `src/render/gl/GLCompositor.ts`: owns an offscreen WebGL2 canvas; compiles one textured-quad program (uniform matrix, uniform alpha, optional solid-color mode for tint quads); exposes `begin(w, h)` / `drawTexture(source, worldRect, transform, alpha, blend)` / `drawSolid(color, alpha, blend)` / `end(): HTMLCanvasElement`.
- [ ] Blend modes implemented and documented: `source-over`, `lighter`, `multiply`, `screen` (premultiplied-alpha correct; `multiply`/`screen` via blendFunc where expressible, else noted shader fallback).
- [ ] Texture cache keyed by source canvas with a `markDirty(source)` API; re-upload only when dirty (full upload v1; subrect upload noted as follow-up).
- [ ] `isSupported()` feature gate + context-loss listener that flips a permanent `failed` latch after 2 losses; all entry points no-op cleanly after failure.
- [ ] No behavior change to the game (module not yet wired).

### S44.2 — Day-frame composite chain through GL behind the flag

**Refined design (epic-start analysis):** blend modes that READ the composed
destination (`multiply`, `screen`, `lighter`) cannot be batched into a
transparent scratch and composited later — the math differs. The exact
decomposition: (a) blit passes (surface, trails, shadow mask, lit canvas)
become GL quads with the matching blendFunc; (b) vector passes (ramps,
mountains, lamp posts, collectibles) rasterize into a shared viewport-sized
2D scratch and flush as a `source-over` quad at blend-context boundaries
(`source-over` is associative, so z-order and output are exact); (c) day lamp
shadows rasterize as a mask in the scratch (2D `multiply` onto transparent ≡
source) and flush as ONE GL `multiply` quad — *more* exact than batching.
The night lit overlay needs a framebuffer pass (static lit texture + GL
carve) — that's S44.3; until then the chain engages only on day frames
(`nightStrength ≤ 0.02`, where the lit pass and lamp glows are inactive) and
night frames render the unchanged Canvas2D path. The flip is pop-free because
nightStrength ramps smoothly through the threshold.

**ACs:**
- [ ] New `?glcomposite=` flag in `src/runtime/PerfFlags.ts` (`1` force-on, `0` force-off; default OFF until S44.5 flips it). When ON, supported, and `nightStrength ≤ 0.02`, `compositeTrack` routes the whole per-layer chain through `GLCompositeChain`; bridge-alpha (EMA) and the P127 cull apply identically.
- [ ] Layer surfaces and trail tiles draw as GL textured quads; tiles mark dirty via a `TiledCanvas` paint listener and unchanged tiles re-use their texture across frames. Receiver-shadow masks (already rasterized standalone) draw as GL `multiply` quads.
- [ ] Vector passes (ramps, ramp shadows, mountains, day lamp posts + shadows, collectibles) rasterize into the shared scratch with the SAME transforms/alpha state the 2D path sets, flushing at blend boundaries — z-order preserved exactly.
- [ ] With the flag OFF (and on night frames), the Canvas2D path is byte-identical to pre-epic (probe baseline holds).
- [ ] Unit tests for the routing decision (flag × support × nightStrength matrix).

### S44.3 — Night path: lit overlay via framebuffer + GL carve

**Refined design:** uploading the per-frame car-shadow-carved lit canvas is a
non-starter (map-scale, ~20 MB/layer/frame). Instead the STATIC baked lit
canvas uploads once per track; per frame, a viewport-sized framebuffer
renders [visible lit region quad → car-shadow carve polygons
(`destination-out` triangles) → P088 ramp polygons (`destination-out`)], and
the FBO texture composites into the chain with `screen` × `nightStrength`.
Lamp glows (additive) accumulate `lighter`-into-transparent in the scratch
and flush as a `lighter` quad (additive is associative — exact).

**Note:** the post-loop atmosphere tint stays on the main ctx — it multiplies
over cars/particles, which render after compositeTrack; moving it would
change z-semantics. Out of scope until cars also move to GL (v2).

**ACs:**
- [ ] Static lit canvases upload once per track (re-upload only on rebake); a viewport-sized FBO performs the per-frame carve; no map-scale per-frame uploads (assert via `glTextureUploads` counter at night steady-state).
- [ ] Car-shadow carve and P088 ramp-polygon carve render as `destination-out` GL geometry in the FBO — same polygons the 2D path computes.
- [ ] Night frames route through the GL chain (the S44.2 day-only gate is lifted); lamp glows flush as `lighter` quads.
- [ ] Visual probes for lighting (11, 13, 20) pass with the flag ON at night and noon.

### S44.4 — Parity probe: GL vs Canvas2D pixel comparison

**ACs:**
- [ ] New probe `scripts/probes/22-glcomposite-parity.mjs`: loads fixture tracks (`autofig8` + one ramp fixture), renders the same frame with `?glcomposite=0` and `=1` at noon AND midnight, and asserts mean per-channel delta below a stated tolerance (document the tolerance and the known acceptable sources of difference, e.g. blend rounding).
- [ ] Probe captures side-by-side screenshots into `agent-docs/visual-probes/glcomposite-parity/`.
- [ ] `compositeBreakdown` gains `glMs` + `glTextureUploads` counters so the perf delta is measurable in live-debug on any device (including a real iPhone via `?debug=1`).

### S44.5 — Rollout default + fallback verification

**ACs:**
- [ ] Default flips to ON when `isSupported()` (desktop + mobile); `?glcomposite=0` remains the escape hatch; failure latch falls back mid-session without a reload (next frame renders via Canvas2D).
- [ ] Forced context-loss test (WEBGL_lose_context extension) verifies the fallback renders correctly and the latch sticks.
- [ ] Full visual probe suite at the documented baseline with the new default.
- [ ] `agent-docs/findings/glcomposite.md` records: architecture, blend-mode mapping table, measured desktop perf delta (compositeBreakdown before/after), and the open question list for v2 (full-GL main canvas, subrect texture uploads).
