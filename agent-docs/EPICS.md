# Epics — SwayTrace

Refactor backlog seeded from `findings/audit-2026-05.md`.

## Epic Backlog

| # | Epic | Priority | Status | Prerequisites |
|---|------|----------|--------|---------------|
| 00 | [ai-split-out](epics/00_ai-split-out/STORIES.md) | High | ✅ Complete | — |
| 01 | [cleanup-and-gates](epics/01_cleanup-and-gates/STORIES.md) | High | ✅ Complete | 00 |
| 02 | [extract-network-controller](epics/02_extract-network-controller/STORIES.md) | High | ✅ Complete | 01 |
| 03 | [state-unification](epics/03_state-unification/STORIES.md) | High | ✅ Complete | 02 |
| 04 | [server-authoritative](epics/04_server-authoritative/STORIES.md) | Low | ⏸ Deferred (2026-05-21) | 03 |
| 05 | [track-sharing](epics/05_track-sharing/STORIES.md) | Medium | ✅ Complete | 03 |
| 06 | [full-strict](epics/06_full-strict/STORIES.md) | Low | Not Started | 01 |
| 07 | [layered-tracks](epics/07_layered-tracks/STORIES.md) | Medium | ✅ Complete (2026-05-21) | 05 |
| 08 | [editor-quality-of-life](epics/08_editor-quality-of-life/STORIES.md) | High | ✅ Complete (2026-05-21) | 07 |
| 09 | [editor-depth-legibility](epics/09_editor-depth-legibility/STORIES.md) | Medium | ✅ Complete (2026-05-22) | 08 |
| 10 | [editor-mariokart-authoring](epics/10_editor-mariokart-authoring/STORIES.md) | Medium | ✅ Complete (2026-05-22) | 09 |
| 11 | [layer-visual-depth](epics/11_layer-visual-depth/STORIES.md) | Medium | ⏸ Parked, partly built (2026-11-17) | 10 |
| 12 | [chunk-classification](epics/12_chunk-classification/STORIES.md) | Medium | ✅ Complete (2026-05-23) | 11 |
| 13 | [per-layer-trails](epics/13_per-layer-trails/STORIES.md) | Medium | ✅ Complete (2026-05-23) | 11 |
| 14 | [2.5d-radical-simplification](epics/14_2.5d-radical-simplification/STORIES.md) | High | ✅ Complete (2026-05-23) | 11, 12, 13 |
| 15 | [mountain-brush](epics/15_mountain-brush/STORIES.md) | Medium | 🔵 5/6 (reopened 2026-05-24 — layer spacing follow-up) | 10, 14 |
| 16 | [editor-ui-react](epics/16_editor-ui-react/STORIES.md) | Medium | ✅ Complete (2026-05-24) | 15 |
| 17 | [road-grain](epics/17_road-grain/STORIES.md) | Low | ✅ Complete (2026-05-24) | 14 |
| 18 | [ramps-first-class](epics/18_ramps-first-class/STORIES.md) | High | ✅ Complete (2026-05-24) | 07, 14 |
| 19 | [simple-shadows](epics/19_simple-shadows/STORIES.md) | Medium | ✅ Complete (2026-05-24) | 15 |
| 20 | [parallax-bg-editor](epics/20_parallax-bg-editor/STORIES.md) | Medium | ✅ Complete (2026-05-24) | 16 |
| 21 | [collectibles-and-boost](epics/21_collectibles-and-boost/STORIES.md) | Medium | ✅ Complete (2026-05-29) | 07, 14 |
| 22 | [trails-on-ramps](epics/22_trails-on-ramps/STORIES.md) | Medium | ✅ Complete (2026-05-25) | 18 |
| 23 | [ghost-lap](epics/23_ghost-lap/STORIES.md) | Small | ✅ Complete (2026-05-30) | — |
| 24 | [street-lamps](epics/24_street-lamps/STORIES.md) | Medium | ✅ Complete (2026-05-30) | 18, 19 |
| 25 | [realistic-lamp-light](epics/25_realistic-lamp-light/STORIES.md) | Medium | ✅ Complete (2026-05-31) | 24 |
| 26 | [lighting-verification](epics/26_lighting-verification/STORIES.md) | Medium | ✅ Complete (2026-05-31) | 25 |
| 27 | [lamp-feel](epics/27_lamp-feel/STORIES.md) | Small | ✅ Complete (2026-05-31) | 26 |
| 28 | [session-persistence](epics/28_session-persistence/STORIES.md) | High | ✅ Complete (2026-05-31) | — |
| 29 | [multiplayer-gameplay-loop](epics/29_multiplayer-gameplay-loop/STORIES.md) | High | ✅ Complete (2026-05-31) | 28 |
| 30 | [track-manager-ux](epics/30_track-manager-ux/STORIES.md) | High | ✅ Complete (2026-06-01) | — |
| 31 | [multiplayer-sessions](epics/31_multiplayer-sessions/STORIES.md) | High | ✅ Complete (2026-06-01) | 28, 29 |
| 32 | [unified-panel-layout](epics/32_unified-panel-layout/STORIES.md) | High | ✅ Complete (2026-06-01) | — |
| 33 | [two-mode-ui](epics/33_two-mode-ui/STORIES.md) | High | ✅ Complete (2026-06-01) | 32 |
| 34 | [track-split](epics/34_track-split/STORIES.md) | Medium | 🟡 Partial (2026-06-02 — LightingBake + TerrainFeatures shipped; layer-geometry / lamps / render-state deferred) | — |
| 35 | [worldrenderer-split](epics/35_worldrenderer-split/STORIES.md) | Medium | 🟡 Partial (2026-06-02 — 3 diagnostic modules shipped; Shadow / Lamp / Ramp renderers deferred) | 34 |
| 36 | [game-split](epics/36_game-split/STORIES.md) | Medium | 🟡 Partial (2026-06-02 — DayCycleManager + HotkeyManager shipped; TrackLoader + SessionManager deferred as bigger refactors) | 34, 35 |
| 37 | [editormanager-split](epics/37_editormanager-split/STORIES.md) | Medium | ⏸ Parked, partly built (2026-11-17) | 34, 35, 36 |
| 38 | [lighting-regressions](epics/38_lighting-regressions/STORIES.md) | High | 🟡 Partial (2026-06-03 — 38.1/38.2/38.3 shipped, 38.4 deferred to E39 as a chunker-level change) | — |
| 39 | [chunker-seam-overshoot](epics/39_chunker-seam-overshoot/STORIES.md) | Medium | ✅ Complete (2026-06-03) | 38 |
| 40 | [unified-seam-geometry](epics/40_unified-seam-geometry/STORIES.md) | High | ✅ Complete (2026-06-03) | 39 |
| 41 | [curved-seam-geometry](epics/41_curved-seam-geometry/STORIES.md) | High | ✅ Complete (2026-06-03) | 40 |
| 42 | [mobile-racing](epics/42_mobile-racing/STORIES.md) | High | ✅ Complete (2026-06-04) | — |
| 43 | [canvas-memory-at-map-scale](epics/43_canvas-memory-at-map-scale/STORIES.md) | High | ✅ Complete (2026-06-11) | — |
| 44 | [webgl-composite](epics/44_webgl-composite/STORIES.md) | High | ✅ Complete (2026-06-11) | 43 |
| 45 | [model-slicer-import](epics/45_model-slicer-import/STORIES.md) | High | ✅ Complete (2026-06-12) | 16 |
| 46 | [car-layer-occlusion](epics/46_car-layer-occlusion/STORIES.md) | High | ✅ Complete (2026-06-13) | 44, 45 |
| 47 | [ramp-transition-rendering](epics/47_ramp-transition-rendering/STORIES.md) | High | ✅ Complete (2026-06-13) | 46 |
| 48 | [ramp-car-shadow](epics/48_ramp-car-shadow/STORIES.md) | High | ✅ Complete (2026-06-13; reopened + S48.3 receiver-pass fix same day) | 47 |
| 49 | [unified-shadow-mask](epics/49_unified-shadow-mask/STORIES.md) | High | ✅ Complete (2026-06-25) | 40, 48 |
| 50 | [car-contact-shadow](epics/50_car-contact-shadow/STORIES.md) | High | ✅ Complete (2026-06-29; reopened + S50.3 ramp fix same day) | 48, 49 |
| 51 | [blob-shadow-receivers](epics/51_blob-shadow-receivers/STORIES.md) | Medium | ✅ Complete (2026-06-29) | 49 |
| 52 | [netcode-hardening](epics/52_netcode-hardening/STORIES.md) | High | ✅ Complete (2026-07-06) | — |
| 53 | [race-loop](epics/53_race-loop/STORIES.md) | High | ✅ Complete (2026-07-07) | 52 |
| 54 | [rooms-and-browser-ux](epics/54_rooms-and-browser-ux/STORIES.md) | High | ✅ Complete (2026-07-07) | 52, 53 |
| 55 | [car-policy](epics/55_car-policy/STORIES.md) | High | ✅ Complete (2026-07-07) | 53, 54 |
| 56 | [accounts-and-upload-moderation](epics/56_accounts-and-upload-moderation/STORIES.md) | High | ✅ Complete (2026-07-07) | — |
| 57 | [ui-consolidation](epics/57_ui-consolidation/STORIES.md) | High | ✅ Complete (2026-07-07) | 53, 54, 55, 56 |
| 58 | [playtest-readiness](epics/58_playtest-readiness/STORIES.md) | High | ✅ Complete (2026-07-07) | 52–57 |
| 59 | lamp-shadow-mask-unify (backlog — no scaffold yet; `applyCarShadowToLitCanvas` destination-out carve is the last shadow site off the E49 monotonic-darken contract) | Low | Backlog | 49 |
| 60 | [server-safe-for-strangers](epics/60_server-safe-for-strangers/STORIES.md) | High | ✅ Complete (2026-11-17) | 52, 54, 56, 58 |
| 61 | [first-five-minutes](epics/61_first-five-minutes/STORIES.md) | High | ✅ Complete (2026-11-17) | 60 |
| 62 | [survives-on-a-phone](epics/62_survives-on-a-phone/STORIES.md) | High | ✅ Complete (2026-11-17; real-iPhone run is the owner's step) | 61 |
| 63 | [nicer-editor-and-track-manager](epics/63_nicer-editor-and-track-manager/STORIES.md) | Medium | ✅ Complete (2026-11-17) | 62 |
| 64 | [visual-consistency](epics/64_visual-consistency/STORIES.md) | Medium | ✅ Complete (2026-11-17) | 63 |
| 65 | [more-sign-in-providers](epics/65_more-sign-in-providers/STORIES.md) | Medium | 🔵 In Progress (2026-11-17) | 64 |
