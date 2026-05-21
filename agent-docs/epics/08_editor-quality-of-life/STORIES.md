# Epic 08: Editor quality-of-life

Make the existing editor stop fighting the author. The data model and runtime are healthy; the editor surface is missing standard interactions (zoom, hotkeys, marquee select, undo, accurate width preview, scale anchor). Each story is independently shippable and each addresses a complaint from the 2026-05-21 editor-UX review.

**Findings reference:** "Editor UX gap analysis + redesign proposal" (chat, 2026-05-21). User pain points called out verbatim: broken width preview, no rect-drag select, no scale anchor, "the entire tool palette is bad UX".

## Stories at a glance

| # | Story | Visible result | Status |
|---|-------|----------------|--------|
| 8.1 | Wheel/pinch zoom + fit-all | Trackpad pinch + scroll-wheel zoom; `F` frames the whole centerline | Not Started |
| 8.2 | Tool hotkeys + tooltips | `V`/`P`/`F`/`D` activate tools; tooltips show the key; active tool unmistakable | Not Started |
| 8.3 | Marquee select + multi-select + group ops | Click-drag in empty space draws a marquee; shift-click adds; group move/delete/relayer | Not Started |
| 8.4 | Scale anchor | A 1:1 car silhouette overlay (toggleable, follows cursor); grid spacing labeled in car-lengths | Not Started |
| 8.5 | Width preview = chunked ribbon | Editor renders the actual ribbon the runtime will produce, not a raw centerline offset | Not Started |
| 8.6 | Undo / redo | `Cmd+Z` / `Cmd+Shift+Z` walk a history of EditorState mutations | Not Started |

**Ship order rationale:** 8.1 (zoom) and 8.2 (hotkeys) are pure ergonomics with zero data-model risk — land them first to make the rest of the work pleasant. 8.5 (preview accuracy) unblocks all visual work downstream because the editor finally shows the truth. 8.3 (marquee) and 8.6 (undo) are bigger but independent. 8.4 (scale) is small but visible.

**Out of scope (intentional):** anything depth-related (E09), anything Mario-Kart-specific (E10), runtime collision changes, server protocol.

---

## Story 8.1 — Zoom + fit-all

**As a** track author **I want** to zoom in and out and quickly frame the whole track **so that** I can work on detail and step back to the overview without leaving the editor.

### Acceptance Criteria
- [ ] Scroll-wheel zoom: wheel without modifiers zooms toward the cursor, clamped to `[0.05, 4.0]` scale.
- [ ] Trackpad pinch zoom (`ctrl+wheel` event, which is what macOS/Chrome emits for pinch) toward cursor, same clamps.
- [ ] `F` key fits the centerline bounding box (plus 10% padding) to the viewport.
- [ ] `1` resets to 1:1 (scale = 1.0) centered on the bundle's `mapSize` centre.
- [ ] Existing pan (trackpad two-finger, middle-drag, Cmd+drag) unchanged.
- [ ] Build + typecheck + lint pass, tests at baseline.

### Out of scope
- Smooth zoom animation (snap is fine for MVP).
- Hotkey discoverability beyond the tooltip work in 8.2.

---

## Story 8.2 — Tool hotkeys + tooltips

**As a** track author **I want** keyboard shortcuts and visible tooltips for every tool **so that** I can switch tools without leaving the canvas.

### Acceptance Criteria
- [ ] Hotkeys: `V` select, `P` pen, `F` finish-line, `D` decoration. Pressed anywhere in the editor (not inside a text input).
- [ ] `Escape` returns to the Select tool from any other tool and clears the current selection.
- [ ] `[` / `]` decrement/increment selected node(s) `layer`; clamps at 0; works on multi-select after 8.3.
- [ ] Toolbar buttons show a tooltip on hover with the shortcut key in monospaced parentheses (e.g. "Pen (P)").
- [ ] Active tool button has unmistakable visual state (filled background + a 2px accent border) — not just a colour tint.
- [ ] The unused "Bounds" button is either wired up to a real action or removed.
- [ ] Build + typecheck + lint pass, tests at baseline.

### Out of scope
- Customisable keybinds.

---

## Story 8.3 — Marquee select + multi-select + group ops

**As a** track author **I want** to select multiple nodes at once and operate on them as a group **so that** I can move/delete/relayer a stretch of track in one action instead of node-by-node.

### Acceptance Criteria
- [ ] Click-drag in empty space (no node under cursor) draws a marquee rectangle (1px dashed border, 10% fill).
- [ ] On marquee release, every node whose centre is inside the rect becomes selected. Replaces prior selection unless `shift` is held (then adds).
- [ ] `shift+click` on a node toggles its selection state.
- [ ] `Cmd+A` selects every node on the current centerline.
- [ ] Multi-selected nodes render with the same highlight as single-selected, plus a faint convex-hull tint so the group is visible at a glance.
- [ ] Dragging any selected node drags ALL selected nodes by the same delta.
- [ ] `Delete` / `Backspace` removes every selected node.
- [ ] `[` / `]` adjust `layer` on every selected node (depends on 8.2 — fine to land 8.2 first).
- [ ] Build + typecheck + lint pass, 2+ jest tests for marquee hit-detection and group ops.

### Out of scope
- Lasso (freeform) selection.
- Per-handle multi-select.

---

## Story 8.4 — Scale anchor

**As a** track author **I want** a real-world size reference visible at all times **so that** I can judge whether the track is appropriately scaled relative to the car.

### Acceptance Criteria
- [ ] Toggleable car-silhouette overlay (`?` to toggle, or a button in a new bottom-right HUD) — when on, follows the cursor at world scale and shows the default car footprint (`CarData.types[0].dimensions`).
- [ ] Grid lines (when visible) labeled at every Nth gridline with their size in "car-lengths" (e.g. "5cl") in a small label near the top-left of the grid quadrant.
- [ ] A persistent small-text HUD bottom-right shows the current zoom factor and the world-units-per-pixel.
- [ ] The toggle state persists in localStorage so it survives reload.
- [ ] Build + typecheck + lint pass, tests at baseline.

### Out of scope
- Multiple reference cars (just the default for now).

---

## Story 8.5 — Width preview = chunked ribbon

**As a** track author **I want** the in-editor width preview to show exactly what the runtime will render **so that** I never have to publish-and-test just to check ribbon shape.

### Acceptance Criteria
- [ ] When the centerline has any non-zero-layer node, `drawGhostPreview` runs the same `chunkByLayer` the runtime does and renders the resulting ribbon polygons (outer + inner open polylines stroked, fill semi-transparent).
- [ ] When the centerline is all layer 0, falls back to the existing legacy preview (BoundsGenerator + offset polylines).
- [ ] Per-layer fill colours mirror the runtime palette (consistent with the layer hue used on nodes).
- [ ] The preview updates on node drag, width-slider change, and per-node-layer change — at most one chunker call per animation frame (debounce).
- [ ] Build + typecheck + lint pass, snapshot test for `drawGhostPreview` chunker integration.

### Out of scope
- Stroke editor for manual stroke override (E10).
- Live runtime parity for decorations (E10).

---

## Story 8.6 — Undo / redo

**As a** track author **I want** Cmd+Z and Cmd+Shift+Z to undo and redo my edits **so that** mistakes are cheap and exploration is encouraged.

### Acceptance Criteria
- [ ] A history stack records snapshots (or diffs) of `EditorState`'s mutating fields: `centerPath`, `defaultWidth`, `widthProfile`, `finishLine`, `decorations`, `seamOverrides`, `deepBackground`.
- [ ] `Cmd+Z` (`Ctrl+Z` on non-mac) restores the previous snapshot; `Cmd+Shift+Z` (`Ctrl+Y`) re-applies.
- [ ] Coalescing: consecutive identical-kind mutations within 500 ms (e.g. dragging a node) collapse into one history entry.
- [ ] History capped at 100 entries; oldest dropped.
- [ ] History cleared on load/import.
- [ ] After undo, the ghost preview, bounds preview, and bundle-export all reflect the restored state.
- [ ] Build + typecheck + lint pass, 3+ jest tests covering basic undo, redo, coalescing.

### Out of scope
- Persistent history across page reloads.
- Branching history.
