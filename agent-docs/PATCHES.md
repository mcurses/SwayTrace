# Patches — SwayTrace

Small, epicless changes tracked here. Created via `/patch <description>`.

| # | Description | Status | Commit |
|---|-------------|--------|--------|
| P001 | WorldRenderer imports REMOTE_INTERPOLATION_DELAY_MS instead of redeclaring | Done | 456d311 |
| P002 | LapCounter START_HYSTERESIS too tight for 120Hz physics (laps never registered) | Done | 574db41 |
| P003–P007 | _Promoted back into E07 as stories 7.5 / 7.6 / 7.7 — they were epic-scope, not patch-scope. See `epics/07_layered-tracks/STORIES.md`._ | Promoted | — |
| P008 | Figure-8 fix: LayerChunker chunks layer 0 too (suppress legacy self-intersecting primary bounds) | Done | d5a75eb |
| P009 | AgentFacade — programmatic editor/runtime control on `window.__SWAYTRACE_AGENT__` | Done | d97f4a5 |
| P010 | Chunked-track playability: car spawns on start line, collision contains the car, checkpoints derive from centerline | Done | e61bdfc |
| P011 | Chunked-track rendering: overlap chunks at seams, layer-sorted draw order, stroke open polylines (no cap edges) | Done | 2cf9c51 |
| P012 | Chunked-track: invisible cap walls removed from collision + bidirectional layer transitions (reverse direction now works) | Done | ed4d3a2 |
| P013 | Chunked-track collision: inner wall normal was inverted (in-place `.reverse()` mutated the returned polyline) — outer wall pushed inward correctly, inner wall pushed *outward* | Done | 90eb723 |
| P014 | Minimap rendering for chunked tracks: read `track.extraBoundariesForRender` + strokes when `suppressPrimary` is set, repaint after `applyExtraRegions` runs (the legacy single-loop was painted with broken bounds) | Done | 9591b88 |
| P015 | Minimap chunked render wrote at `world × scale + position` into the OFFSCREEN canvas — position is for the later `drawImage` composite, not the offscreen draw. Coords landed off-canvas, leaving the minimap empty. Test now asserts offscreen coords are bounded. | Done | 4db92de |
| P016 | Above/below hierarchy in main track render: each layer>0 chunk now casts a soft drop shadow before its fill so bridges visibly sit above the lobes at crossings | Done | 1e159ea |
| P017 | Always chunk (even flat all-layer-0 tracks): self-crossing closed loops were falling back to legacy `BoundsGenerator` → broken `sanitizeRing` → glitch-through walls. New `generateClosedRibbon` handles single-full-loop runs with wrap-aware tangents and no caps. | Done | 3b0898a |
| P018 | Chunker arc-length sample→node mapping + runtime geo-layer snap. LayerChunker used `Math.floor(sFrac * N)` but `EditorPath.resampleWithParams` produces arc-length-uniform samples — layered chunks ended up geometrically displaced from their canonical nodes, dragging the layer-1 chunk into the user's layer-0 driving zone (NT1337 glitching). Fix: pass `nodeArcLengthFractions` into the chunker; runtime calls new `Track.geoLayerAt()` to snap `car.layer` to geometric containment after transition polygons run. | Done | 343fcc8 |
| P019 | Geo-layer snap was too aggressive: cars driving on the layer-0 road UNDER a bridge XY got promoted to the bridge layer (since `geoLayerAt` returns the HIGHEST containing layer) and then bonked the bridge's edge wall mid-loop. Fix: new `Track.geoLayerSnapTarget(x, y, currentLayer)` returns null if the car's current layer's chunk still contains it. Bridge promotion stays the job of `LayerTransitionController` polygons (P012); the snap only fires when the current layer's chunk no longer contains the car. | Done | 504b05c |
| P020 | day-cycle: lower noon elevation so shadows stay visible at midday (0.15..0.9 → 0.12..0.62) | Done | 9e289e2 |
| P021 | ramp self-shadow: skip a ramp's own from/to-layer chunks when casting onto its warp | Done | 94b89d3 |
| P022 | DayCycleHUD: live light readout (angle/elev/shadow) + window.__SWAYTRACE_LIGHT__ for diagnosing missing-shadow bug | Done | 42de316 |
| P023 | TEMP: bypass static shadow path cache + DUMP_SHADOWS diagnostic | WIP | 97b37c6 + e57cb54 |
| P024 | shadow diagnostics moved from console.log to debug HUD (per-layer L/skip/casters/alpha block) | Done | c0801a3 |
| P025 | shadow stats also emitted to live-debug session log (kind: shadowStats, 4Hz) so I can read them server-side | Done | 3a8b7c1 |
| P026 | shadowStats: pixel-readback alpha from shadow canvas (center + per-car) to distinguish empty path vs lost composite | Done | 9f21abd |
| P027 | FIX: flat-layer shadow source-in only clipped the FIRST fill to road; second (car) fill was clipped to staticPath. Combine into one Path2D. | Done | a4e196e |
| P028 | PERF: revert P023 cache bypass + P026 per-frame getImageData. Composite went 1.5ms → 14ms; now restored. | Done | ebc8660 |
| P029 | editor: layer-aware mountain compositing — rings at layer<0 (base) paint BEFORE centerline/transitions so they sit under the track like in-game | Done | 146232d |
| P030 | editor: full layer-aware compositing — single per-layer walk interleaves chunk regions + mountain rings matching runtime compositeTrack order. Supersedes P029. | Done | 4ba192f |
| P031 | flat-layer shadows: hole-punch at mountain ↔ bridge overlap. Split static path into ellipses + polygons, fill separately source-over, clip via destination-in. | Done | df0efa1 |
| P032 | shadows tick like a clock under day cycle. Drop 2°-bucket static path cache, restore per-caster viewport AABB cull, build fresh paths every frame. | Done | 3d824e2 |
| P033 | smooth bridge fade on approach: per-layer EMA toward target (τ=150ms) + smoothstep easing on the geometric blend | Done | 5386cb1 |
| P034 | bridge fade: radial "glow" falloff using signed distance to nearest bridge chunk — fade starts before the car enters the polygon | Done | d4e1f84 |
| P035 | editable mountain color gradient: baseColor + peakColor pickers per mountain (and in the brush) | Done | e60d1ca |
| P036 | mountain color picker: swap Mantine ColorInput for @uiw/react-color-sketch (react-color SketchPicker look) in a popover behind a swatch | Done | f86dbf0 |
| P037 | metaball mountains: per-layer compiled blobs via marching squares (visual swap; shadows still cast ellipses, follow-up patch) | Done | 5f73a86 |
| P038 | mountain resize: alt+drag instead of shift+drag (shift now ONLY toggles multi-select; no more doubled gesture) | Done | 9ff59f9 |
| P039 | mountain shadows now cast from P037 metaball blob polygons (flat + ramp shadow paths) — shadow matches the merged visual silhouette | Done | cd2a866 |
| P040 | mountain shadow specks: re-add per-mountain frustum-base ellipse (dropped in P039) to anchor the shadow chain and bridge the gap to high-layer projections | Done | 2b2e59e |
| P041 | editor inputs (trackName, nodeWidth, nodeLayer) snap back: callbacks now push the new value back to the React adapter so 60Hz Inspector re-renders don't overwrite the typed/dragged value | Done | f39f574 |
| P042 | mountain steepness prop — peak-shrink rate [0, 1] per-mountain (0=cylinder, 0.75 legacy default, 1=cone). Brush slider + selection NumberInput. | Done | 38fbefc |
| P043 | metaball slivers: true field center-sample for saddle disambiguation + drop open contour chains so canvas auto-close doesn't draw long implicit edges | Done | 6ce2e8e |
| P044 | metaball: revert P043's drop-open-chains check (it removed ~70% of mountains); keep the saddle center-sample improvement | Done | 30008a3 |
| P045 | metaball: bidirectional chain walker — when forward walk dead-ends, walk backward from seed to discover the chain's other half; fuses pre-P045's two open-half polygons into one with short canvas auto-close | Done | 43a7140 |
| P046 | metaball CELL_SIZE 12 → 6 — finer marching-squares grid reduces saddle ambiguity zones and shortens any residual auto-close edges (4× more cells per bake, edit-time only so fine) | Done | e501b7c |
| P047 | revert P046 — CELL_SIZE 6 made track-load take 20s (bake runs on load not just on edit) and the sliver reduction was negligible | Done | 140a008 |
| P048 | metaball diagnostic — emit per-bake stats (per-layer grid, segments, closed/open polygon counts, boundary-segment count, max auto-close len, elapsed ms) to live-debug log; no behavior change | Done | 4d4f002 |
| P049 | replace hand-rolled marching squares with d3-contour for metaball mountains — d3-contour's asymptotic-decider always emits closed GeoJSON polygons, eliminating the open-chain slivers (P048 showed 58% open chains, max auto-close 12k world units) | Done | 695fe94 |
| P050 | drop dead paper.js dependency — `paper` + `@types/paper` were in `dependencies` but never imported anywhere in `src/` | Done | eb3bf8b |
| P051 | consolidate `pointInPolygon` + `pointToSegmentDistance` into `GeometryUtils` — drop duplicates in `Track.ts`, `LayerTransitionController.ts`, `CheckpointGenerator.ts` | Done | 55088b6 |
| P052 | mountain perf diagnostic — emit per-frame `mountainPerf` (fill ms + verts + count + would-cull, shadow ms + verts + count + culled) plus per-layer breakdown to live-debug log; no behavior change, debug=1 only | Done | 55b20c1 |
| P053 | composite + particle perf diagnostic — emit per-frame `compositeBreakdown` (surface / rampSurface / rampShadow / recvShadow / trail / mountain ms + per-layer) + particle smoke/spark ms+drawn to live-debug; no behavior change, debug=1 only | Done | 6637dff |
| P054 | mountain perf wins — cached AABB at bake + Path2D cache + viewport cull on fill loop + addPath(DOMMatrix) for receiver shadows. A/B vs mountainless track showed mountains were costing ~3.4ms avg / ~15ms max | Done | a1d7adc |
| P055 | spark blend mode `overlay` → `source-over` — overlay reads+blends underlying pixels, making sparks 2.7× more expensive on the mountain track. Try-it-and-see visual change | Done | 4f75991 |
| P056 | jitter diagnostic — per-frame ring buffer (dtRender, dtStep, car/cam pos, raw + floored transform origin, sub-pixel remainder) + `J` hotkey to dump the last ~4s to `jitterMark` in live-debug. debug=1 only | Done | 69916cf |
| P057 | jitterMark transport fix — bump express body limit 1mb → 10mb + force-flush jitterMark client-side so multiple taps don't batch past the cap; was silently 413ing and dropping the dumps | Done | f779d30 |
| P058 | car wobble fix — render-time interpolation between fixed-step physics ticks (Gaffer "Fix Your Timestep" pattern). Snapshot prev pose on each `Car.update()`, lerp in `Game.renderFrame` before camera + render, restore after | Done (no-op for wobble) | 050467b |
| P059 | continuous jitter stream — every 500ms emits `jitterStream` with last ~64 per-frame entries (car/cam/transform/sub-pixel) to live-debug; no hotkey needed, drive normally and analyse post-hoc. debug=1 only | Done | 966a94f |
| P060 | car wobble — two real fixes per the jitterStream data: (a) frame-rate-independent camera lerp `k = 1 - exp(-dt/τ)` (τ=75ms) replacing the constant 0.2-per-frame that caused half-car-length lag oscillation under dtRender variance, (b) strip `Math.floor` on per-layer setTransform origins to eliminate the residual 1px snap | Done | 0fbd71b |
| P061 | frame rate unevenness — particle pool 2000 → 1200 + per-player 150 → 100. P060's jitterStream data showed ~10% of frames at 40-50fps caused entirely by `decorParticles` spikes (15-17ms), driven by sparkDrawn p95=1494/max=1729 | Done | 3927982 |
| P062 | spark-disable A/B toggle — `?nosparks=1` URL param (or `window.__SWAYTRACE_NOSPARKS__ = true` in DevTools) skips the spark draw pass so the user can compare framerate feel with and without spark rendering | Done | 10cd814 |
| P063 | spark color batching — quantize each spark's (h,s,b·brightness,alpha) into 24×10×12×20 buckets, set fillStyle ONCE per bucket then fillRect each spark; eliminates ~95% of per-spark CSS-parse + HSLColor alloc cost. Pixel-near-identical | Done | 787cb0f |
| P064 | noDaytime A/B toggle — `?noDaytime=1` URL param (or `window.__SWAYTRACE_NODAYTIME__ = true` in DevTools) suppresses light + atmosphere → shadow pass short-circuits, no multiply-tint overlay. Lets the user A/B-test whether the day cycle is the residual perf cost | Done | 2136e23 |
| P065 | debug run labels — `window.debugLabel('myExperiment')` in DevTools emits a `debugLabel` event so the analyst can pair labels with subsequent stream/perfFrame events up to the next page reload | Done | 28dbf94 |
| P066 | bridge stutter — bake-time decimated `MountainBlob.simplePolygon` (~64 verts) used by ramp shadow tracePolygon path. Peak blobs were 5500+ verts × N visible ramps × per-vertex non-affine projection = ~7ms shadow spike under bridges; cuts that ~50-80× | Done | 21a50ee |
| P067 | E21 collectibles spawned outside road — `widthSeries[idx]` is a unitless multiplier (~1.0), not a full width in world units. My buggy interpretation collapsed `usable` to 0 (orbs landed on the centerline at best). Fix: `localHalfWidth = halfWidth * widthSeries[idx]`. Tests were also wrong (used widthSeries=80 which masked the bug) — corrected to multiplier semantics + 2 new tests at production scale | Done | 4b3a0c3 |
| P068 | E21 feel pass — center-biased spawn (triangular `rng()-rng()` instead of uniform); 5× orb diameter (core 50, halo 150) + 5× pickup radius (25→125); burst inherits picker's momentum so it travels with the car (water-barrel feel) instead of staying static behind the boost; optimistic local removal on pickup so the orb disappears immediately instead of re-firing pickup every physics tick for ~30ms during server RTT; proto extensions for burst velocity over the wire | Done | e0cfdb7 |
| P069 | P068 momentum-inheritance was invisible — fed `car.velocity` (internal car-physics units, ~0.5-2) instead of world units/sec (~500-1500). 0.85× multiplier produced ~1 u/s inheritance vs ~150 u/s radial scatter → particles looked purely radial = "static". Derive carVx/Vy from `(position - prevPos) / stepSec` (units-agnostic). Bumped fraction to 0.8 per user ask | Done | 999e3c1 |
| P070 | E21 collectibles feature flag — `COLLECTIBLES_ENABLED = false` in `src/collectibles/config.ts` (URL override `?collectibles=1`). Gates the 4 wiring sites in Game.ts (track-load seeding, pickup detection, snapshot callback, burst callback). All E21 code intact; user-disabled per gameplay-feel mismatch | Done | 31ccdeb |
| P071 | game fullscreen — drop the 0.996 visible-factor on canvas, body 99vw/99vh → 100vw/100vh, Mantine defaultColorScheme="dark" so its body background isn't white, add window-resize handler that re-fits canvas on viewport change. White frame around the game is gone | Done | 89fbfdf |
| P072 | HUD consolidation + F-hotkey fullscreen — lap times (Best/Last/Current) merged into HighscorePanel (above the scores table, monospace, matching table style). BoostBar removed from AppUI (component file kept). F key toggles real browser fullscreen (hides OS chrome); accepts e.key='f' or e.code='KeyF' for layout independence; ignored when typing in inputs and when modifiers are held | Done | 2d9d720 |
| P073 | fullscreen polish — minimap re-anchors to bottom-left on resize (was static at init y, drifted mid-screen in fullscreen); UI-toggle hotkey moved Escape → KeyU so Escape stays free for browser-fullscreen exit | Done | 8035ba5 |
| P074 | README: features + hotkeys map (replaces the one-line stub) | Done | 7cae0f5 |
| P075 | Minimap polish: subtle near-black border, drop non-start checkpoints, mute start line to light grey | Done | 9488e59 |
| P076 | Persistent best-lap HUD — large Orbitron digits, bottom-centre, digit-height > car length | Done | b99fe99 |
| P077 | HUD-toggle scope: split always-on (minimap, best-lap) from togglable (scoreboard, inputs); default hidden; best-lap dimmed | Done | a0876bc |
| P078 | Street lamps: 5× spacing (240→1200), much larger radius (180→500), flatter shader falloff for brighter halo | Done | 775b25a |
| P079 | Street lamps fix: drop saturation hack (flat-white disc artifact), shrink radius (500→280), lamps illuminate own-layer road too (>=) | Done | 646f6ce |
| P080 | Track.mapSize never updated after construction → lighting bake clipped lamps past the initial DEFAULT_MAP_SIZE bounds. Add Track.setMapSize + call from Game.applyMapSize; also resize the cached PointLightGL canvas | Done | 45baf4e |
| P081 | Street lamps radius scaled to road's halfWidth (×2.5) so the halo actually reaches the far track border instead of always being 280 world units regardless of road width | Done | 2f1c5b5 |
| P082 | Street lamps radius bumped: factor 2.5→6 + absolute minimum 1000 world units, since real tracks have much wider visible spans than the centerline's halfWidth suggests | Done | 408acaf |
| P083 | New `hoonicat` car type — hoonivan stats, 55×64 dims (about 2× hoonivan), sprite-based render (cardboard-box cat). Adds optional `CarType.sprite` + image-render branch in `Car.render`, leaves rect path for the existing rect-only types | Done | 779535f |
| P084 | Physically correct night lighting on ramp surfaces — per-lamp Lambert (slope normal · light direction) × radial-distance falloff, projected onto the ramp warp polygon via the (t,s) parametric system already used by `drawShadowsForOneRamp`. Replaces the leaky "lit canvas spills past ramp edge into the void" symptom with focused per-lamp halos that respect ramp slope angle | Done | 3c73d6d |
| P085 | Rebake Lighting button in the play-mode debug HUD — mirrors the editor button. Hot-reload bake without leaving the game | Done | ae06336 |
