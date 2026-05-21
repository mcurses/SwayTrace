# Notes — Epic 08: editor-quality-of-life

## Why this epic exists

The 2026-05-21 figure-8 authoring session (P008–P013) was the first sustained use of the track editor as an end-user. The editor data model + runtime is fine; the *surface* fights the author. Listed pain points (verbatim from chat):

- Track width preview is broken
- Select tool doesn't allow rectangle selection by dragging
- No visual anchor for scale (small car to see if the track is huge or tiny)
- Entire tool palette is bad UX
- No zoom controls
- No undo/redo

This epic addresses the "generic 2D editor table stakes" subset. Depth-aware UI (E09) and Mario-Kart-specific authoring tools (E10) follow.

## Architectural notes

- All work in this epic stays in `src/editor/` and `src/mode/EditorManager.ts`. No runtime or network changes.
- The editor renders in its own canvas (`EditorViewport`), distinct from the play-mode canvas. Hotkeys must attach to the editor's container and listen for focus to avoid hijacking text-input keystrokes.
- Undo/redo (8.6) needs care around `EditorState` mutability — it's currently a class with mutating methods, so snapshots should be deep-copies of just the serialisable subset (the same fields `Serializer.toBundle` reads). Don't snapshot derived caches.
- Marquee selection (8.3) turns "selectedNode" into "selection: Set<NodeId>". Touch every existing site that reads `selectedNode` and make it work for sets — keep the single-selection convenience accessor for read sites that only ever operated on one node.
- Width-preview parity (8.5) wants the editor to import `chunkByLayer` directly. Already exported from `LayerChunker.ts` and used by `Game.applyExtraRegions` and `AgentFacade.chunkPreview` — same call shape.

## What stays unchanged

- `TrackBundle` schema, `Serializer`, `BoundsGenerator`, `chunkByLayer`, all runtime.
- Existing pan controls and viewport class shape.
- Toolbar visual style (mostly) — buttons get tooltips + active-state polish but the dark-strip layout stays.

## Estimation

Minimum-viable for the whole epic: ~2-3 hours of focused work (each story is 20-40 min, plus an end self-rate).
Polish-complete: probably ~4-5 hours once tooltip aesthetics, smooth marquee feel, and undo coalescing edge cases are dialled in.
