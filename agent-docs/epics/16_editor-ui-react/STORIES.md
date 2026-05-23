# E16 — Editor UI in React/Mantine

User ask (2026-05-24): "lol is the editor ui still canvas? i thought we
switched to react completely. … redesign editor ui in cool useful react
with a good concept and use /epic-start on it".

## Context

The world view stays Canvas2D — that part is correct and not in scope.
The **chrome** around the canvas (toolbar, settings panels, mountain
stats, hotkey modal) is currently ~900 lines of imperative `document.
createElement` DOM in `src/editor/EditorUI.ts`, separate from the rest
of the app which already uses React + Mantine (`src/ui/AppUI.tsx`,
`TrackManagerOverlay`, `LapHUD`, `BoostBar`, `HighscorePanel`). The
imperative chrome is hard to extend (every new control needs hand-rolled
DOM + querySelector lookup + manual show/hide), styling is one-off
injected `<style>` tags, and reactive state pushes are scattered
(`updateNodeSelection`, `updateValues`, `updateMountainSelection`,
`setUndoState`, `setSaveDirty`, …).

## The concept

A *game-tool feel*, not a form-fill feel. Inspired by Aseprite / Figma:

- **Left rail (icon-only tool palette)** — 36×36 buttons stacked: Pen,
  Select, Finish, Decor, Brush, Mountain. Active tool gets an accent
  ring. Hotkey shown in tooltip. Always visible.
- **Right inspector (context-sensitive panels)** — what you see here
  depends on what's selected:
  - Nothing selected → Track settings (Width, Resample, Auto-Shrink,
    Deep BG, Track name) collapsed by default.
  - Node(s) selected → Node panel (Type label, Width, Layer, Seam
    overrides). Shows "N selected" for multi.
  - Decoration selected → Decoration panel.
  - Mountain(s) selected → Mountain stats panel (Base / Peak /
    Radius / Seed; bulk-edit when count > 1).
  - Mountain tool active → Mountain brush settings (Base, Peak,
    Radius, Spacing) above the inspector.
- **Top action bar** — Play, Save (with dirty dot), Undo / Redo, Export,
  Import, Rebuild (danger), Hotkeys. Sticky at the top.
- **Layer panel** stays where it is (already its own component) but
  gets dressed in Mantine.
- **Hotkey modal** uses Mantine `Modal` instead of bespoke DOM.

Keep the canvas full-bleed under the chrome — chrome floats on top with
subtle backdrop blur so the world is always visible.

## Story 16.1 — React shell that preserves the EditorUI imperative API

The migration boundary is the public surface of `EditorUI`, not
`EditorManager`. EditorManager today calls `setActiveTool`,
`updateValues`, `setSaveDirty`, `setUndoState`, `updateNodeSelection`,
`updateMountainSelection`, `setSeamOverrideUI`, `setNodeWidthControl*`,
`setNodeLayerControl*`, `show`, `hide`, `destroy`. The React adapter
implements that exact interface so 16.1 lands without touching
EditorManager at all.

- [x] `src/editor/react/EditorChromeAdapter.tsx` exposes the same public
  method names as today's `EditorUI`. Each method mutates an internal
  state record and triggers a React re-render of the root.
- [x] `src/editor/react/EditorChrome.tsx` is the React root —
  `MantineProvider` + an empty stub view in 16.1 (real panels land in
  later stories). Mounts into its own `<div>` appended to
  `document.body`; unmount on `destroy()`.
- [x] Shared types extracted to `src/editor/editorChromeTypes.ts`;
  legacy `EditorUI.ts` re-exports them so all existing imports keep
  working. Dep-injection slot in Game.ts will swap once S2 makes the
  React chrome render something useful.
- [x] No new tests. This is a pure code-move + adapter; the existing
  jest suite stays green at baseline. (Per CLAUDE.md code-move
  exception.)

## Story 16.2 — Tool palette + action bar in Mantine

- [x] Left rail tool palette with the six tools as icon buttons
  (`@tabler/icons-react`). Active tool gets a Mantine filled variant.
- [x] Top action bar with Play / Save / Undo / Redo / Export / Import /
  Rebuild / Hotkeys, in that visual order. Save shows a Mantine
  `Indicator` dot for dirty. Undo / Redo disable when stack empty.
- [x] Tool hotkeys still work — bindings stay in `EditorManager`
  (handleKeyDown), the UI just calls back the same `onToolChange`.
- [x] `IEditorChrome` interface added to `editorChromeTypes.ts`; both
  legacy `EditorUI` and the new `EditorChromeAdapter` implement it so
  EditorManager's dep slot accepts either. Game.ts wires the adapter.

## Story 16.3 — Context-sensitive inspector

- [x] Single right-side `Inspector` component renders one of:
  `<MountainBrushPanel>`, `<MountainStatsPanel>`, `<NodePanel>`,
  `<TrackSettingsPanel>`, depending on tool + selection summary the
  EditorChromeAdapter pushes in.
- [x] Mountain brush settings render at the top of the inspector when
  the Mountain tool is active. State persists across tool switches
  (lifted to Inspector, matching legacy behaviour).
- [x] No more `querySelector` from EditorManager — push state via
  React props, EditorManager calls the same adapter methods it did
  before and React handles the rest.
- [x] Seam override row shows inside Node panel when EditorManager
  pushes `setSeamOverrideUI(true, …)`.
- [x] Track Settings panel is collapsible; Track Name input, Width
  slider, Resample N, Auto-Shrink, Deep BG block (enable + layer +
  sprite + depth) all wired to the same callbacks the legacy UI used.
- [x] Decoration selection: kept out of scope — old EditorUI didn't
  render a dedicated decoration panel either (just hit-test + drag).
  If a decoration panel is wanted later, file it as a follow-up.

## Story 16.4 — Hotkey help modal in Mantine

- [x] Replace the bespoke hotkey help DOM with Mantine `Modal`,
  organized into Tools / View / Selection & edit groups.
- [x] Add Cmd+C / Cmd+V (mountains), Cmd+Z / Cmd+Shift+Z (undo/redo),
  and the bulk mountain drag entries the imperative version forgot.
- [x] Action bar Help button drives `helpOpen` flag in
  `EditorChromeState`; Modal close handler clears it. EditorManager's
  legacy `openHotkeyHelp()` is dead code (deleted in S5).

## Story 16.5 — Delete the old EditorUI

- [x] `src/editor/EditorUI.ts` deleted via `git rm`. The single source
  of editor chrome is React.
- [x] `EditorUICallbacks` (kept the name) lives in
  `editorChromeTypes.ts` as the props contract; `onShowHelp` removed
  since the modal is now driven by an adapter-internal `helpOpen`
  flag, not a callback.
- [x] `EditorManager.openHotkeyHelp()` (~75 lines of hand-rolled DOM)
  deleted. Stale `// Settings come from EditorUI` comment updated.
- [x] Build, typecheck, jest baseline all green. No new `any` types.

## Out of scope (intentional MVP cuts)

- Visual redesign of the layer panel (LayerPanel keeps its existing
  styling for this epic).
- Drag-and-drop reordering of any panels.
- Theming / dark-mode toggle (whatever Mantine theme the rest of the
  app uses is what we inherit).
- Replacing Canvas2D rendering with React — the canvas stays.
- Persisting panel layout (collapsed/expanded) across sessions.

## Findings reference

- `src/editor/EditorUI.ts` (entire file) — 900-line imperative source
  to replace.
- `src/ui/AppUI.tsx`, `src/ui/TrackManagerOverlay.tsx` — existing
  React/Mantine patterns to copy.
- `src/mode/EditorManager.ts` — every `editorUI.<method>` call site
  needs the same callback to keep firing after the swap.
