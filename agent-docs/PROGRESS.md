# Progress — SwayTrace

Last synced: 2026-06-03

| # | Epic | Stories | Status |
|---|------|---------|--------|
| 00 | ai-split-out | 4/4 | Complete (2026-05-20, smoke check deferred to owner) |
| 01 | cleanup-and-gates | 5/5 | Complete (2026-05-20, 3 strict flags deferred to E06) |
| 02 | extract-network-controller | 4/4 | Complete (2026-05-20) |
| 03 | state-unification | 4/4 | Complete (2026-05-20) |
| 04 | server-authoritative | 0/5 | ⏸ Deferred (2026-05-21) — revisit when cheating, persisted leaderboards, or competitive multiplayer become a real ask |
| 05 | track-sharing | 4/4 | Complete (2026-05-21) |
| 06 | full-strict | 0/3 | Not Started (deferred from E01.5) |
| 07 | layered-tracks | 7/7 | Complete (2026-05-21 — runtime + per-node layer authoring + seam overrides + deep parallax; one follow-up: per-region deep-bg granularity) |
| 08 | editor-quality-of-life | 6/6 | Complete (2026-05-21) |
| 09 | editor-depth-legibility | 4/4 | Complete (2026-05-22) |
| 10 | editor-mariokart-authoring | 4/4 | Complete (2026-05-22) |
| 11 | layer-visual-depth | partial | 🔵 In Progress (2026-05-23) |
| 12 | chunk-classification | done | Complete (2026-05-23) |
| 13 | per-layer-trails | done | Complete (2026-05-23) |
| 14 | 2.5d-radical-simplification | 4/4 | Complete (2026-05-23 — fade gate stripped to one rule, per-chunk bridgeOver, replay-trace regression suite. One AC pending user manual run.) |
| 15 | mountain-brush | 5/6 | 🔵 Reopened 2026-05-24 — layer spacing follow-up story added |
| 16 | editor-ui-react | 5/5 | Complete (2026-05-24 — full chrome migration to React/Mantine; ~975 LOC of imperative DOM deleted) |
| 17 | road-grain | 1/1 | Complete (2026-05-24 — perpendicular dashed ticks with center gradient) |
| 18 | ramps-first-class | 3/3 | Complete (2026-05-24 — smooth car renderLayer lerp + editable rampLengthFraction + portal-kind retired) |
| 19 | simple-shadows | 5/5 | Complete (2026-05-24 — global light + per-track override, car / mountain / decoration shadows, visible-rect culling) |
| 20 | parallax-bg-editor | 5/5 | Complete (2026-05-24 — BackgroundLayer model, renderer integration, editor panel, load-preset, legacy migration + deepBg absorption) |
| 21 | collectibles-and-boost | 5/5 | Complete (2026-05-29 — glowing orb collectibles + deterministic spawn, controller invariant, pickup burst, +10 boost with natural drag decay, server-authoritative multiplayer sync) |
| 22 | trails-on-ramps | 4/4 | Complete (2026-05-25 — perspective-correct trails on ramp warp surfaces via WebGL2 textured-quad pass; awaits user visual confirmation) |
| 23 | ghost-lap | 4/4 | Complete (2026-05-30 — drive against your own best-lap ghost; default ON, restart per start-line crossing, vanish on finish; awaits user drive-test) |
| 24 | street-lamps | 4/4 | Complete (2026-05-30 — auto-placed lamps + WebGL2 point-light night shadows w/ bridge occluder projection; day shadows free; 200ms perf gate + editor Rebake button; awaits user drive-test) |
| 25 | realistic-lamp-light | 4/4 | Complete (2026-05-31 — light masked to road via destination-in at bake time, lamps placed via checkpoint .a/.b road-edge intersections, per-layer z-order, runtime car shadow with destination-out per visible lamp; awaits user drive-test) |
| 26 | lighting-verification | 2/2 | Complete (2026-05-31 — Playwright probe with C0–C9 assertions, all green; iteration fixed radius factor + car-shadow lamp filter; C5 deferred for a true crossing fixture) |
| 27 | lamp-feel | 3/3 | Complete (2026-05-31 — radius factor 0.5/floor 200, attached convex-hull shadow, bigger lamp sprite (60h post + r=12 bulb + r=60 glow), probe extended to 12/12 with bake-vs-composite shadow detection; awaits user drive-test) |
| 28 | session-persistence | 7/7 | Complete (2026-05-31 — sqlite-backed server session store + per-tab sessionStorage identity, bootstrap-fetch + apply, best-lap + ghost cache, pose persist + restore-at-spawn, reload-survives-reload probe 6/6 green) |
| 29 | multiplayer-gameplay-loop | 6/6 | Complete (2026-05-31 — trackId/carType/lapFinish/boost on the wire, remote filter by track, lap-finish toast, boost ring on remotes, /leaderboard endpoint + UI panel, two-page integration probe 5/5 green) |
| 30 | track-manager-ux | 5/5 | Complete (2026-06-01 — authorSessionId on bundles + authorName join on list, Browse-server tab w/ auto-fetch + Refresh, per-row "Publish to server" w/ P090 reason surfacing, probe 18 4/4 green) |
| 31 | multiplayer-sessions | 6/6 | Complete (2026-06-01 — in-memory RoomStore + 5 REST endpoints, `roomId` on the wire + server-side broadcast filter (truly private temp sessions), RoomController polling for track-follow + host-left revert, SessionPanel host/browse/join/leave UI, stale-remote prune (3 s), probe 19 4/4 green) |
| 32 | unified-panel-layout | 7/7 | Complete (2026-06-01 — PanelSlot 8-anchor primitive + migrated 12 panels (play HUDs, editor chrome, ported LayerPanel + SpritePalette from pure-DOM to React, slot-mounted toast + DayCycleHUD). Live screenshots confirm HighscorePanel/LeaderboardPanel and Inspector/LayerPanel no longer collide. Bridge wizard explicitly deferred — full-screen modal, separate scope.) |
| 33 | two-mode-ui | 7/7 | Complete (2026-06-01 — Inspector + Track Settings split into separate components, new `Sidebar` primitive with tabbed editor right column (Inspector / Layers / Track / contextual Sprites), Decor tool auto-promotes Sprites tab, play-mode chrome trimmed to lean default with U/L/H hotkeys for Highscore/Leaderboard/master, player controls collapsed to gear-icon popover. Live screenshots confirm no overlaps in either mode; Inspector overflow bug structurally impossible.) |
| 34 | track-split | 4/8 | 🟡 Partial (2026-06-02 — shared `geometry.ts` + pure helpers + TerrainFeatures + LightingBake shipped; Track 1572→1153 LOC. Layer-geometry / lamps / render-state deferred as smaller-LOC follow-ups.) |
| 35 | worldrenderer-split | 3/7 | 🟡 Partial (2026-06-02 — JitterDiagnostics + PopupRenderer + PerfProfiler shipped; WorldRenderer 2983→2785 LOC. Shadow / Lamp / Ramp renderers deferred — coupled to compositeTrack closures.) |
| 36 | game-split | 2/6 | 🟡 Partial (2026-06-02 — DayCycleManager + HotkeyManager shipped; Game 2040→1955 LOC. TrackLoader + SessionManager deferred — the big intertwined ones.) |
| 37 | editormanager-split | 1/8 | 🟡 Partial (2026-06-02 — HistoryManager shipped; EditorManager 2528→2527 LOC. Per-tool extractions + RenderPipeline + Persistence deferred — they're the bulk but heavily coupled.) |
| 38 | lighting-regressions | 4/5 | 🟡 Partial (2026-06-03 — S38.1 diagnostic overlays ✅, S38.2 investigation ✅, S38.3 fix daytime bridge shadow (broken extraLayerForRender cast post-E34.2) ✅, S38.5 lock with probes ✅. S38.4 night BLUE/RED chunk-seam artifacts deferred to E39 — chunker-level change, 1 AC unchecked.) |
| 39 | chunker-seam-overshoot | 3/3 | Complete (2026-06-03 — S39.1 probe ramp-foot detector + strip scan, S39.2 LayerChunker overlap → world-distance, S39.3 lock + tombstone update. Architectural fix correct + verified; wh00p BLUE artifact diagnosed as lamp-coverage rather than chunker mask, filed as follow-up in NOTES.md.) |
| 40 | unified-seam-geometry | 6/6 | Complete (2026-06-03 — P107 probe shipped first, then 40.2 bundle migration → 40.5+40.1 paired chunker rewrite + invariant test → 40.4 drawLayer carve deletion → 40.3 bake clone+carve deletion → 40.6 probe verification + tombstone update. Chunker now ends at ramp edges with literally shared vertices; carve/overlap mechanics retired. User gameplay verification deferred.) |
| 41 | curved-seam-geometry | 6/6 stories (18/19 ACs; 1 user-deferred per rules) | Complete (2026-06-03 — 41.1 arcWalkFromSample utility (8/8 unit tests) → 41.4 curved-fixture invariant test (RED) → paired 41.2+41.3 buildSeamParallelogram + chunker arc-walk integration (GREEN) → 41.5 downstream zero-source-change verification → 41.6 wh00p probe shows tilted parallelogram ramp. Shared-vertex invariant now holds at any curvature.) |
| 42 | mobile-racing | 7/7 | Complete (2026-06-04 — MobileEnv `?mobile=1` + PWA viewport meta · analog input pipeline `InputController.setAnalog` w/ keyboard-compat physics · pure joystickMath + TouchControls overlay (joystick + GAS/BRAKE/HB buttons) · mobile HUD branch in AppUI + minimap top-right + MobileMenu drawer · SessionPanel size-md / LeaderboardPanel larger rows / TrackManager fullScreen · enterImmersive on first touch + PortraitHint w/ live orientation media-query · PerfFlags `?mobile-perf=low` skips bake + lamp shadows. 33 new tests + Playwright smoke verifies hamburger / drawer / joystick / GAS→analog. Editor stays desktop-only per scope.) |
| 43 | canvas-memory-at-map-scale | 4/4 | Complete (2026-06-11 — canvas audit instrumentation + lazy trail tiles + content-sized layer canvases + before/after verification; −75% memory on autofig8) |
| 44 | webgl-composite | 5/5 | Complete (2026-06-11 — GLCompositor + compositorMath (transform math reproduces setTransform semantics, 6 unit tests) → day-frame chain behind ?glcomposite (direct quads + blend-boundary scratch batches) → night framebuffer lit overlay w/ shared carve geometry + lighter glow batches → parity probe 24 (noon meanΔ≤0.001, midnight ≤0.025, zero outliers, in-page A/B) → default ON + context-loss drill (lose→2D fallback, restore→resume, 2nd loss→permanent latch). Desktop M4 Chrome: GL 0.17 vs 2D 0.12 ms/frame (negligible cost); Safari win pending real-device run via glMs counters.) |
| 45 | model-slicer-import | 5/5 | Complete (2026-06-12 — render-based 3D→layers import: pure slicer cores (mask→polygons w/ holes, color extraction) → tsconfig es2020 code-splitting (bundle 36→12.4 MiB tree-shake win) + three.js lazy-chunk slab backend (backface-capping cross-sections) → SlicedModelFeature union + blob bake reusing the mountain composite/shadow pipeline → import dialog w/ live stacked preview + per-slice recolor + Inspector panel + kind-generic select/drag/scale → fixtures + UI-driven probe 25 (3/3; cone colors, torus holes, tree undercut, composite pixel) + probe-flake root cause documented. 41 new unit tests.) |
| 46 | car-layer-occlusion | 3/3 | Complete (2026-06-13 — split track composite at car layer so higher bridge/model/mountain layers occlude the car (overlay-injection seam, GL flush/re-begin, zero extra uploads) + environment fade (dOcclude=min(dBridge,dBlob)) so models fade like bridges when driven under. splitLayers 10 tests; probe 26 (fade 0.38 under / solid above / occlusion pixel flip); probe 24 parity unchanged. 3 probe-positioning artifacts diagnosed + documented.) |
| 47 | ramp-transition-rendering | 0/3 | 🔵 In Progress (2026-06-13 — smooth car transition across ramps: occlusion follows ramp-hi + shadow follows renderLayer) |
