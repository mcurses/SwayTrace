# E16 Notes — Editor UI in React/Mantine

## What the imperative chrome currently does

`src/editor/EditorUI.ts` (~900 LOC) owns:
- Tool palette (6 buttons, hotkey hints, active-class toggle).
- Mountain brush settings (Base, Peak, Radius, Spacing) — only shown
  when Mountain tool is active.
- Mountain stats panel (15.5) — only shown when ≥1 mountain selected;
  inputs go blank when values differ.
- Track settings (Width, Resample, Auto-Shrink, Deep BG, Name) inside a
  collapsible `<details>`.
- Node selection panel (Type, Width, Layer, Seam overrides) — only
  shown when a node is selected.
- Action bar (Play, Save with dirty indicator, Undo, Redo, Export,
  Import, Rebuild, Hotkeys).
- All styled by injecting a `<style data-editor-styles>` block.

State pushes from EditorManager → UI:
- `setActiveTool(tool)` toggles button active class + shows/hides
  Mountain brush settings.
- `updateValues(state)` re-syncs sliders/inputs from EditorState.
- `updateNodeSelection(id, nodes)` shows/hides node panel + writes label.
- `updateMountainSelection(stats|null)` shows/hides mountain stats panel.
- `setSaveDirty(dirty)` toggles a CSS class on the Save button.
- `setUndoState(canUndo, canRedo)` enables/disables Undo / Redo.
- `setSeamOverrideUI(visible, ...)` — seam panel inside node section.

Every one of these has to keep working after the migration so the
EditorManager keeps being the single source of truth.

## React/Mantine pattern already in the repo

- `src/ui/mount.tsx` mounts an `AppUI` root inside `<div id="ui-root">`
  with a `MantineProvider`.
- `src/ui/TrackManagerOverlay.tsx` is the closest reference: a sizable
  Mantine overlay with sections, buttons, lists, and callbacks driven
  by an external manager (similar shape to what EditorChrome needs).
- `src/ui/components/*` shows how small HUD widgets are structured.

EditorChrome can either mount into its own root or piggyback on the
existing `ui-root` Mantine context. Probably its own root is cleaner
since the editor's show/hide lifecycle is independent.

## Migration plan in one line per story

- 16.1 — drop in EditorChrome shell, side-by-side with EditorUI; flag
  EDITOR_REACT_CHROME picks which one EditorManager mounts.
- 16.2 — tool palette + action bar in React.
- 16.3 — context inspector replaces the rest of the imperative panels.
- 16.4 — Mantine Modal for hotkey help.
- 16.5 — flip the flag permanently, delete the old file, remove flag.

## Open questions to resolve in 16.1

- Mantine version — what does the rest of the app use? Pin to the same
  one to avoid theme drift.
- Where does EditorChrome's root mount? New `<div id="editor-root">`
  appended next to `ui-root`, or reuse `ui-root`?
- Are `@tabler/icons-react` already in deps, or does the action bar use
  text glyphs (▶, ↶, ↷, ?) for parity with current?
