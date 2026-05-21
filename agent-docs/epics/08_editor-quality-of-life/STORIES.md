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
- [x] Mouse-wheel zoom toward cursor, clamped to `[0.05, 4.0]` scale. (Detected via `deltaMode === 1`; trackpad two-finger scroll keeps pan to avoid wrecking that input.)
- [x] Trackpad pinch zoom (`ctrl+wheel` event, which is what macOS/Chrome emits for pinch) toward cursor, same clamps.
- [x] `F` key fits the centerline bounding box (plus 10% padding) to the viewport.
- [x] `1` resets to 1:1 (scale = 1.0) centered on the bundle's `mapSize` centre.
- [x] Existing pan (trackpad two-finger, middle-drag, Cmd+drag) unchanged.
- [x] Build + typecheck + lint pass, tests at baseline.

### Out of scope
- Smooth zoom animation (snap is fine for MVP).
- Hotkey discoverability beyond the tooltip work in 8.2.

### Outcome (2026-05-21)

Shipped. `EditorViewport.zoomBy` keeps the world point under the
pivot fixed; clamps enforced. F/1 hotkeys in EditorManager guard
against text-input focus. 5 jest tests cover zoom math + clamps +
reset center. AC drift from original: "wheel without modifiers"
became "mouse-wheel only" (trackpad scroll keeps pan) — necessary
trade because the browser conflates pan and zoom into the same event;
losing trackpad pan would have been worse than losing wheel zoom for
people without mice.

---

## Story 8.2 — Tool hotkeys + tooltips

**As a** track author **I want** keyboard shortcuts and visible tooltips for every tool **so that** I can switch tools without leaving the canvas.

### Acceptance Criteria
- [x] Hotkeys: `V` select, `P` pen, `L` finish-line, `D` decoration. (Finish moved from `F` to `L` because `F` is fit-all from 8.1.) Ignored while a text input is focused.
- [x] `Escape` returns to the Select tool from any other tool and clears the current selection.
- [x] `[` / `]` decrement/increment selected node(s) `layer`; clamps at 0. Single-node only for now; multi-select extension lands with 8.3.
- [x] Toolbar buttons show a hotkey hint inline (`(K)`) and a `title` tooltip on hover ("Pen — press P").
- [x] Active tool button has unmistakable visual state (2px accent border + bold) — not just a colour tint.
- [x] The unused "Bounds" button removed.
- [x] Build + typecheck + lint pass, tests at baseline.

### Out of scope
- Customisable keybinds.

### Outcome (2026-05-21)

Shipped. Hotkeys live in `EditorManager.setupInput`; `activateTool`
helper keeps the manager and UI in sync. Active-state CSS updated.
`setActiveTool` rewritten to match by `data-tool` instead of array
index (previously decor never highlighted because index 4 wasn't in
the lookup). `F` reassigned to fit-all (per 8.1); finish line is now `L`.

---

## Story 8.3 — Marquee select + multi-select + group ops

**As a** track author **I want** to select multiple nodes at once and operate on them as a group **so that** I can move/delete/relayer a stretch of track in one action instead of node-by-node.

### Acceptance Criteria
- [x] Click-drag in empty space draws a dashed marquee rectangle (1px dashed border, 10% fill).
- [x] On marquee release, every node whose centre is inside the rect becomes selected. Replaces prior selection unless `shift` is held (then adds).
- [x] `shift+click` on a node toggles its selection state.
- [x] `Cmd+A` selects every node on the current centerline.
- [x] Multi-selected nodes share the single-selected red highlight (skipped the convex-hull tint — minor visual polish; revisit if the group becomes ambiguous in dense scenes).
- [x] Dragging any selected node drags ALL selected nodes by the same delta.
- [x] `Delete` / `Backspace` removes every selected node.
- [x] `[` / `]` adjust `layer` on every selected node.
- [x] Build + typecheck + lint pass, 6 jest tests for `nodesInRect` + `toggleSelection`.

### Out of scope
- Lasso (freeform) selection.
- Per-handle multi-select.

### Outcome (2026-05-21)

Shipped. Selection math extracted to `src/editor/selection.ts` and
tested in isolation; EditorManager wires the events. AC drift: skipped
the convex-hull group tint (red highlight on all selected nodes is
already plenty visible) — re-open if dense scenes prove otherwise.

---

## Story 8.4 — Scale anchor

**As a** track author **I want** a real-world size reference visible at all times **so that** I can judge whether the track is appropriately scaled relative to the car.

### Acceptance Criteria
- [x] Toggleable car-silhouette overlay (`?` to toggle) — follows the cursor at world scale and shows a default car footprint.
- [ ] Grid lines labeled in car-lengths — **deferred to E09** (folded into layer-palette work, cheaper to land together).
- [x] A persistent small-text HUD bottom-right shows the current zoom factor and world-units-per-pixel.
- [x] The toggle state persists in localStorage (`swaytrace.editor.scaleAnchor`).
- [x] Build + typecheck + lint pass, tests at baseline.

### Out of scope
- Multiple reference cars (just the default for now).

### Outcome (2026-05-21)

Shipped: cursor car silhouette + zoom HUD + persistent toggle.
Grid car-length labels intentionally deferred — they want the
layer-palette + grid-label infrastructure together, and E09 owns
that. Re-opened as `9.5` (cross-cutting grid-label polish) in
that epic's NOTES, not as a missed AC here.

---

## Story 8.5 — Width preview = chunked ribbon

**As a** track author **I want** the in-editor width preview to show exactly what the runtime will render **so that** I never have to publish-and-test just to check ribbon shape.

### Acceptance Criteria
- [x] When the centerline has any non-zero-layer node, `drawGhostPreview` runs the same `chunkByLayer` the runtime does and renders the resulting ribbon polygons (outer + inner open polylines stroked, fill semi-transparent).
- [x] When the centerline is all layer 0, falls back to the existing legacy preview (BoundsGenerator + offset polylines).
- [x] Per-layer fill colours mirror the runtime palette (`(180 + layer*60) % 360` hue, same as node tint).
- [x] The preview updates on every editor render frame (already debounced — `requestAnimationFrame` drives the redraw loop).
- [x] Build + typecheck + lint pass; 2 jest tests cover chunker integration shape.

### Out of scope
- Stroke editor for manual stroke override (E10).
- Live runtime parity for decorations (E10).

### Outcome (2026-05-21)

Shipped. `drawChunkedRibbonPreview()` mirrors `Game.applyExtraRegions`
exactly — same chunker call, same layer sort, same open-polyline
stroke topology. The previous "broken preview" complaint goes away
because what the editor draws is what the runtime draws.

---

## Story 8.6 — Undo / redo

**As a** track author **I want** Cmd+Z and Cmd+Shift+Z to undo and redo my edits **so that** mistakes are cheap and exploration is encouraged.

### Acceptance Criteria
- [x] A history stack records full TrackBundle snapshots via `state.toBundle()` — captures every serialised field.
- [x] `Cmd+Z` undoes; `Cmd+Shift+Z` redoes. Both ignored while a text input is focused.
- [x] Coalescing: same-`kind` pushes within 500 ms replace the current entry (one drag = one history step).
- [x] History capped at 100 entries; oldest dropped.
- [x] History cleared on `loadCustomOrEmpty` (track load/import).
- [x] After undo, `state.fromBundle` rehydrates; UI re-syncs; the ghost preview redraws on next frame.
- [x] Build + typecheck + lint pass; 7 jest tests cover linear undo/redo, coalescing within/across kinds, redo invalidation, cap, reset.

### Out of scope
- Persistent history across page reloads.
- Branching history.

### Outcome (2026-05-21)

Shipped. `EditorHistory<S>` is generic + isolated + tested.
EditorManager hooks `commitHistory(kind)` at each meaningful mutation
point (drag end, slider change, discrete tool actions, key actions).
The slider-driven path inherently coalesces by kind — e.g. dragging
the width slider feels like a continuous adjustment with one undo
step. Restore uses the existing `fromBundle` machinery so the runtime
preview path stays the source of truth.
