# E37 — EditorManager.ts split

Status: 🟡 Partial (2026-06-02) — HistoryManager shipped (EditorManager 2528→2527 LOC, but high conceptual clarity gain). Per-tool modules + RenderPipeline + PersistenceManager deferred — they're the bulk of EditorManager but also the most coupled (selection state crosses tools, RenderPipeline reads ghost paths from tools as parameters).

## Why

`src/mode/EditorManager.ts` is 2528 LOC and owns the entire editor.
Plan-agent identified 9 cohesive splits (6 tools + RenderPipeline +
Persistence + History).

## Stories

## S37.1 — HistoryManager

Extract `history`, `commitHistory`, `ensureHistory`, `restoreFromHistory`, `refreshUndoButtons` → `src/editor/HistoryManager.ts`.

- [x] Undo / redo still works (Cmd+Z, Cmd+Shift+Z).

## S37.2 — PersistenceManager (deferred)

Extract `saveCurrent`, `exportCurrent`, `importFile`, `loadCustomOrEmpty`, `maybeForkBeforePersist`, dirty tracking → `src/editor/PersistenceManager.ts`.

- [ ] Deferred — touches editorState + boundsGenerator + editorUI + history + Serializer. Needs careful dep injection.

## S37.3 — RenderPipeline (deferred)

Extract `render` + 15+ `drawX` methods + caches → `src/editor/rendering/RenderPipeline.ts`.

- [ ] Deferred — biggest single win for EditorManager (~400 LOC) but needs every tool's ghost path as a parameter; do after tools extract.

## S37.4 — FinishTool + PenTool + DecorTool (deferred)

- [ ] Deferred — small tools but require modifierKeys + cursorWorld + editorState bridge.

## S37.5 — BrushTool (deferred)

- [ ] Deferred — brush ghost rendering must coordinate with RenderPipeline.

## S37.6 — MountainTool (deferred)

- [ ] Deferred — largest tool, multi-selection + clipboard + UI sync; do last.

## S37.7 — SelectTool (deferred)

- [ ] Deferred — must come last; selection clearing logic spans all domains.

## S37.8 — Verify

- [ ] EditorManager under 800 LOC. (Partial — 2528 → 2527; the tool extractions would deliver the bulk of the win.)
- [x] Build + typecheck clean.
- [x] Tests 368/371 (3 baseline failures unchanged).
