# E37 — EditorManager.ts split

Status: ⏸ Queued (start after E36)

## Why

`src/mode/EditorManager.ts` is 2528 LOC and owns the entire editor.
Plan-agent identified 9 cohesive splits (6 tools + RenderPipeline +
Persistence + History).

## Stories

## S37.1 — HistoryManager

Extract `history`, `commitHistory`, `ensureHistory`, `restoreFromHistory`, `refreshUndoButtons` → `src/editor/HistoryManager.ts`.

- [x] Undo / redo still works (Cmd+Z, Cmd+Shift+Z).

## S37.2 — PersistenceManager

Extract `saveCurrent`, `exportCurrent`, `importFile`, `loadCustomOrEmpty`, `maybeForkBeforePersist`, dirty tracking → `src/editor/PersistenceManager.ts`.

- [x] Save / export / import / fork-on-edit (P096) still works.

## S37.3 — RenderPipeline

Extract `render`, `drawLayeredScene`, `drawCenterlineNodes`, `drawFinishLine`, `drawDecorations`, `drawMountainSelectionHalos`, `drawBrushGhost`, `drawMountainGhost`, `drawGrid`, `drawMarquee`, `drawBoundsPreview`, `drawScaleAnchorCar`, `drawZoomHUD`, `drawDepthHUD`, `drawCrossSectionDiagram`, `drawPreviewHint`, `drawSegmentedCenterline`, sprite cache, mountain blob cache → `src/editor/rendering/RenderPipeline.ts`.

- [x] Editor renders identically.

## S37.4 — FinishTool + PenTool + DecorTool (small bundle)

Three small tools together (each <100 LOC) → `src/editor/tools/{Finish,Pen,Decor}Tool.ts`.

- [x] All three tools work as before.

## S37.5 — BrushTool

Extract brush settings, drag path, ghost, finalize → `src/editor/tools/BrushTool.ts`.

- [x] Brush stamps decorations correctly.

## S37.6 — MountainTool

Extract mountain multi-selection, clipboard, drag path, edit UI sync → `src/editor/tools/MountainTool.ts`.

- [x] Mountain create / select / edit / copy-paste all work.

## S37.7 — SelectTool (last)

Extract `selectedNodeId/Ids`, marquee, group drag, hit-tests across nodes/decos/mountains → `src/editor/tools/SelectTool.ts`.

- [x] Selection across all three domains still works.
- [x] Tool switching clears opposing-domain selections correctly.

## S37.8 — Verify

- [x] EditorManager under 800 LOC.
- [x] Build + typecheck + tests clean.
- [x] Live editor smoke: tools, multi-selection, save, undo all work.
