# God-files shrink plan — 2026-06-02

Continuation of E34/E35/E36/E37 with concrete LOC ceilings, enforced
by `.claude/hooks/loc-target.sh`.

## Targets

| File | Now | Target | Need to shed |
|---|---|---|---|
| `src/components/Playfield/Track.ts` | 1153 | **600** | 553 |
| `src/Game.ts` | 1955 | **900** | 1055 |
| `src/render/WorldRenderer.ts` | 2785 | **1200** | 1585 |
| `src/mode/EditorManager.ts` | 2529 | **1000** | 1529 |

Total ~4720 LOC to relocate into focused modules.

## Story sequence (smallest delta first → buy momentum)

### Track.ts (need 553)
1. **TrackLayerGeometry** — `extraLayers` + `geoLayerAt` + `isUnderRealBridgeCrossing` + `signedDistanceToBridgeAt` + `distanceToLayerChunks`. ~200 LOC.
2. **TrackStreetLamps** — `streetLamps` + `STREET_LAMP_SPACING` + `rebuildStreetLamps`. ~50 LOC.
3. **TrackRenderState** — `centerlineSamples` + ramp polygons + `smoothPath` + `drawRoadGrain` + setters. ~250 LOC.
4. Move `getWallHit` into `trackGeometryQueries` (pure fn over a `LayerCollision` snapshot). ~80 LOC.

### Game.ts (need 1055)
5. **TrackLoader** — `loadTrack` + `applyMapSize` + `applyExtraRegions` + `applyLayerTransitions` + `loadDecorationsForTrack` + `loadBackgroundLayersForTrack` + `loadDeepBackgroundForTrack` + `publishCurrentTrackIfLocal` + `ensureTrackAvailableLocally` + `bootstrapSharedTrackFromUrl` + `rerenderTrack` + `renderLayerCanvases` + `handleEditorExport`. ~500 LOC.
6. **SessionManager** — `sessionSnapshot` + `lastSavedPose` + `localLapNumber` + `maybeSavePose` + `currentPoseSnapshot` + `poseForLoadedTrack` + `setPlayerName` + `setCarType`. ~250 LOC.
7. **BestLapTrackGenerator** — `createTrackFromBestLap` + `sampleToAnchors`. ~150 LOC.
8. Trim Game further (loop wiring stays, but inline helpers can collapse). ~200 LOC.

### WorldRenderer.ts (need 1585)
9. **ShadowRenderer** — `drawShadowsForReceiver` + `drawShadowsForOneRamp` + `applyCarShadowToLitCanvas` + shadow state. ~450 LOC.
10. **RampRenderer** — `drawRampSurfaces` + `RampTrailGL` ownership + `RampLightGL` lifecycle. ~400 LOC.
11. **StreetLampRenderer** — `drawStreetLamps` + `drawStreetLampShadows` + `drawStreetLampsAtLayer` + `drawStreetLampShadowsAtLayer`. ~250 LOC.
12. **TrailRenderer** — `drainTrails` + the per-player trail draw block + remote trail lag. ~250 LOC.
13. **CarRenderer** — per-layer car render with boost flash + ghost. ~250 LOC.

### EditorManager.ts (need 1529)
14. **RenderPipeline** — `render` + `drawLayeredScene` + `drawCenterlineNodes` + `drawFinishLine` + `drawDecorations` + `drawMountainSelectionHalos` + `drawBrushGhost` + `drawMountainGhost` + `drawGrid` + `drawMarquee` + `drawBoundsPreview` + `drawScaleAnchorCar` + `drawZoomHUD` + `drawDepthHUD` + `drawCrossSectionDiagram` + `drawPreviewHint` + `drawSegmentedCenterline` + sprite cache + mountain blob cache. ~450 LOC.
15. **PersistenceManager** — `saveCurrent` + `exportCurrent` + `importFile` + `loadCustomOrEmpty` + `maybeForkBeforePersist` + `lastSavedAt` + `computeDirty` + `refreshDirtyIndicator`. ~150 LOC.
16. **MountainTool** — mountain multi-selection + clipboard + drag path + edit UI sync. ~320 LOC.
17. **SelectTool** — node/deco/mountain hit-tests + marquee + group drag. ~280 LOC.
18. **BrushTool** — brush settings + drag path + ghost + finalize. ~140 LOC.
19. **PenTool + FinishTool + DecorTool** — three small tools. ~180 LOC.

## Pace target

Average extraction took ~10 min in the first burn. With 19 extractions
queued, this is ~3-4 hours of focused work. Commit each extraction;
don't try to batch.

## Stop hook escape valve

`touch .claude/loc-target-disable` releases the hook. Useful if a
genuine architectural issue requires user input (e.g. a story turns
out to need different boundaries than planned).
