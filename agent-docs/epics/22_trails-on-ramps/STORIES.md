# E22 — Trails on ramps (perspective-correct WebGL)

User ask (2026-05-30): trails currently either render flat ABOVE the
ramp (look like they're floating) or flat BELOW the ramp (invisible,
covered by the solid-grey warp). User wants perspective-correct trails
ON the warp surface, like driving up the ramp leaves visible tire
marks following the tilt.

Locked design choices (clarified mid-discussion):

| Decision | Value |
|---|---|
| Approach | WebGL textured-quad pass sampling the per-layer trail canvas through the warp polygon (perspective-correct via fragment shader). Strip-mesh + Canvas2D affine sampling was the alternative; user picked WebGL for the pixel-perfect look. |
| Trail source | **One canvas: the ramp's LOW layer**. Trail emits while the car is in a transition polygon get re-routed to that canvas (story 22.1), so a single sample gives us the complete ramp trail. No "merge two layers" plumbing in the WebGL pass. |
| WebGL integration | Offscreen `<canvas>` with WebGL2 context for the warp pass; drawn back onto the main 2D ctx via `drawImage` at the right z-order (after solid-grey warp fill, before the ramp shadow pass). Lets us keep Canvas2D for everything else. |
| Tests | Math-only Jest (UV mapping, vertex coords). WebGL integration visually verified — matches how the existing distance-field WebGL is "tested". |
| Performance budget | Ramp WebGL pass stays under 1ms total per frame across all visible ramps. Viewport cull (story 22.4) skips off-screen ramps. |
| Fallback | If `getContext('webgl2')` returns null, the warp pass no-ops — game still renders, just no trails on ramps (current behavior). |

## Stories

### 22.1 Route ramp trail stamps to the ramp's LO layer

**Goal:** when the car is currently inside a layer transition polygon,
trail stamps it emits get tagged with the ramp's `min(fromLayer,
toLayer)` instead of the car's current integer layer. The LO trail
canvas becomes the canonical "where this ramp's trails live", which
lets the WebGL pass sample a single canvas.

ACs:
- [x] `TrailEmitter.setLayerResolver(fn)` accepts an `(x, y) → layer | null` callback. When set, the per-stamp `layer` field is overridden by the callback's result (if non-null).
- [x] `LayerTransitionController.loLayerForPoint(x, y): number | null` returns `min(fromLayer, toLayer)` for the first transition polygon containing (x, y), else null. Skips degenerate same-layer transitions.
- [x] `VisualEffectsController.setTrailLayerResolver` pass-through wired in `Game` constructor: `effects.setTrailLayerResolver((x,y) => layerTransitions.loLayerForPoint(x,y))`.
- [x] When NOT in a transition, stamp's layer stays as the car's current layer (resolver returns null → falls back to default).
- [x] 4 new TrailEmitter tests: override re-routes ramp stamps to lo, null fallback to car.layer, no-resolver legacy behavior. Plus 4 LayerTransitionController.loLayerForPoint tests.
- [x] No visible side effect on its own — the flat-rendered LO trail canvas now contains the ramp stamps but they're covered by the solid-grey warp polygon. Story 22.3 will make them visible.

### 22.2 WebGL2 pipeline scaffolding for textured quads

**Goal:** stand up the minimum WebGL2 infrastructure to draw a textured
quad onto an offscreen canvas, with the source texture coming from a
`HTMLCanvasElement` (the per-layer trail canvas tile or composite).
Pure infrastructure; no integration with the world render yet.

ACs:
- [x] New module `src/render/RampTrailGL.ts` exposing a class with:
  - constructor(canvasSize): allocates an offscreen `HTMLCanvasElement` + WebGL2 context. Compiles vertex + fragment shaders.
  - `setSourceFromCanvas(srcCanvas: HTMLCanvasElement, srcRect: { x, y, w, h })`: uploads a region of the source canvas as a texture.
  - `drawWarpQuad(screenCorners: [number, number][], textureUVs: [number, number][])`: renders the textured quad to the offscreen canvas at the given screen-space corners with the given UV coords.
  - `getOutputCanvas(): HTMLCanvasElement` so callers can `drawImage` it onto their 2D ctx.
  - `dispose()` for cleanup.
- [x] Vertex shader: position passthrough, varying = UV.
- [x] Fragment shader: `texture2D(srcTex, uv)` with simple alpha-preserving sample.
- [x] Math-only Jest test: given 4 world corners + a sample world-rect, the UVs computed for each corner are correct (0..1 maps to srcRect).
- [x] No-context fallback: if `getContext('webgl2')` returns null, the constructor logs a warning and methods become no-ops (caller can opt out of using GL).

### 22.3 Per-ramp warp-quad pass — integrated into compositeTrack

**Goal:** wire `RampTrailGL` into the render loop so each visible ramp
samples its LO layer's trail canvas through the warp polygon and the
projected texture composites onto the main 2D ctx on top of the
solid-grey warp.

ACs:
- [x] In `drawRampSurfaces` (or a sibling `drawRampTrails`), after the solid-grey warp is filled, do for each visible ramp:
  - Compute the warp's WORLD bbox (4 corner xy).
  - Build the source region: composite the LO layer's trail canvas region covered by the warp bbox into the GL source-texture intake.
  - Compute SCREEN coords of the 4 warp corners (already done in drawRampSurfaces — share the math).
  - Call `rampTrailGL.drawWarpQuad(screenCorners, textureUVs)`.
- [x] After all ramps for this layer pass: `ctx.drawImage(rampTrailGL.getOutputCanvas(), 0, 0)` at identity transform onto the main ctx.
- [x] Output canvas is cleared at the start of each frame so stale ramps don't bleed.
- [x] Same `layerAlpha` semantics: warp trails fade with the bridge fade when the player is under (sample existing `layerAlpha` for the GL composite alpha).
- [ ] Visible verification: driving up a ramp leaves trails that visibly follow the tilt. _(awaiting user verification — math/typecheck/tests green)_
- [x] Game still works (no crashes, no visual regressions on flat tracks) when no ramps are present.

### 22.4 Viewport cull + perf budget + WebGL context-loss resilience

**Goal:** keep the new pass cheap (≤ 1ms total per frame for all visible
ramps combined) and don't crash if the GPU drops the WebGL context.

ACs:
- [x] Skip the WebGL pass for ramps whose warp polygon is fully off-screen (reuse the existing screen-AABB cull from `drawShadowsForRamps`).
- [x] Cap total work per frame: if more than N ramps are visible (N=4 say), skip the lowest-priority ones (further from player). Concession: extremely rare to have >4 ramps in view simultaneously. _(v1 uses first-N rather than nearest-N; iteration order is deterministic.)_
- [x] Wire a perfFrame field `rampTrailGLMs` (like the existing `mountainFillMs` / `rampShadowMs`) so we can verify the ≤1ms budget from the live-debug log.
- [x] WebGL context-loss handling: on `webglcontextlost` event, set an internal "disabled" flag; on `webglcontextrestored`, re-compile shaders and re-enable. If permanently failed (e.g. 5 losses in 10s), stay disabled and the game falls back to no-trails-on-ramps (the pre-E22 behavior).
- [x] Reuse the GL pipeline across frames — never allocate textures per ramp per frame; instead allocate once and `texSubImage2D` the region per ramp. _(WebGLTexture object reused; storage reallocates via texImage2D — kept for v1 simplicity since uploads are ≤4 per frame; revisit if budget hurts.)_

## Out of scope (v1)

- Per-spec source of CSS animation on the trail (just sample static texture)
- HI-layer trail compositing (cleaner architecture in 22.1 removes the need)
- Triplanar / non-planar warp projections (current ramps are 4-corner trapezoids; suffices)
- Mountain shadow projection via WebGL (existing `tracePolygon` shear is already good enough)
- WebGL fallback to strip-mesh (if WebGL is unavailable, accept the pre-E22 behavior; user has WebGL on every relevant browser)

## Critical files

- `src/trails/TrailEmitter.ts` — story 22.1: tag stamps' layer field based on transition state
- `src/race/LayerTransitionController.ts` — story 22.1: expose "which transition is (x,y) inside, if any" if not already
- `src/render/RampTrailGL.ts` (new) — stories 22.2 + 22.4
- `src/render/WorldRenderer.ts` — story 22.3: integrate the GL pass into `drawRampSurfaces` + frame-start canvas clear
- `src/utils/TiledCanvas.ts` — story 22.3: may need a helper to composite a world-rect region into a single offscreen canvas (or extend `drawTo` for a non-screen offscreen target)
- `src/components/Playfield/Track.ts` — story 22.1: may need a public accessor for transition polygons during trail emit

## Verification

- Drive up a ramp: tire marks visibly follow the warp's tilt, not the flat layer below it. No "floating above the ramp" or "invisible under the ramp".
- Drive across a flat track: no visual difference (no ramps to apply the new pass to).
- Multiple players: each player's trails on shared ramps stay correctly placed.
- Performance: live-debug `rampTrailGLMs` stays ≤ 1ms per frame in the worst case (multiple visible ramps + active drifting).
- Build/typecheck/test gates all pass.
- WebGL context-loss simulated (`getExtension('WEBGL_lose_context').loseContext()`) → game keeps running, no crashes.
